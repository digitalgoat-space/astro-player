/**
 * Background backfill: decodes frames the player never showed — behind a seek, or below a stacked
 * Reverse Warp — into the frame history, so a reverse run finds them there.
 *
 * It is the only part of Reverse Warp that downloads or decodes, and it runs only for holes in the
 * history: normal playback fills the history by copying the frames it shows (capture, browser.ts).
 * Work is per HLS segment of a low rung (one closed GOP each): fetched by byte range — at most once
 * per segment while in flight or recently done — demuxed (fmp4.ts), decoded once from its keyframe up
 * to the last frame needed, and only the frames for empty slots are copied; every other decoded
 * frame is closed at once. Segments run one at a time, newest first (the order a reverse run needs
 * them). The decoder exists only while there is work: it is closed when the queue drains.
 */
import { parseFragment, type InitInfo, type Sample } from './fmp4';
import { segmentAt, type Segment } from './hls';
import type { FrameHistory, Picture } from './history';

/** What the backfill decodes: one rendition's init info, segment index and decoder configuration. */
export interface ReverseSource {
  init: InitInfo;
  segments: Segment[];
  config: VideoDecoderConfig;
}

export interface ChunkInit {
  type: 'key' | 'delta';
  /** Microseconds. */
  timestamp: number;
  duration: number;
  data: Uint8Array;
}

/** The slice of VideoDecoder used (adapted in browser.ts, faked in tests). */
export interface DecoderLike {
  readonly decodeQueueSize: number;
  decode(chunk: ChunkInit): void;
  flush(): Promise<void>;
  close(): void;
  /** Resolves once the decode queue has shrunk (or shortly, without `dequeue` events). */
  waitForQueue(): Promise<void>;
}

/** A decoded frame (VideoFrame): only its timestamp is read before it is copied or closed. */
export interface FrameLike {
  readonly timestamp: number | null;
  close(): void;
}

export interface BackfillHost {
  /** The rendition to decode (loaded once, cached by the host); null where it can't be decoded. */
  source(): Promise<ReverseSource | null>;
  fetchSegment(segment: Segment, signal: AbortSignal): Promise<Uint8Array>;
  createDecoder(config: VideoDecoderConfig, output: (frame: FrameLike) => void, error: (e: unknown) => void): DecoderLike;
  /** Copy the frame and close it. */
  retain(frame: FrameLike): Picture;
  now(): number;
}

/** A segment decoded this recently (ms) isn't fetched again for the same holes. */
const RETRY_AFTER_MS = 5000;
/**
 * An idle decoder is kept this long (ms) before it is closed: holes come in bursts (after a seek, then
 * as a reverse run reaches them), and each new hardware decoder costs a fresh initialisation.
 */
const IDLE_CLOSE_MS = 4000;
const MAX_DECODE_QUEUE = 12;
const us = (seconds: number) => Math.round(seconds * 1e6);

export class Backfill {
  private readonly history: FrameHistory;
  private readonly host: BackfillHost;
  private readonly abort = new AbortController();
  private source: ReverseSource | null = null;
  private sourceFailed = false;
  private decoder: DecoderLike | null = null;
  /** Segment indices waiting, newest first. */
  private queue: number[] = [];
  private readonly attempted = new Map<number, number>();
  private running = false;
  private dead = false;
  /** Frames wanted by the segment being decoded, by timestamp (µs). */
  private want: Map<number, number> | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  /** Segments fetched (tests check there are no duplicates). */
  readonly fetched: number[] = [];
  /** Decoders created (tests check they are reused). */
  decodersCreated = 0;

  constructor(history: FrameHistory, host: BackfillHost) {
    this.history = history;
    this.host = host;
  }

  /** Whether any work is queued or running. */
  get busy(): boolean {
    return this.running || this.queue.length > 0;
  }

  /** Fill the empty slots from `newest` down to `oldest` (media times). Cheap when nothing is missing. */
  request(newest: number, oldest: number): void {
    if (this.dead || this.sourceFailed) return;
    const holes = this.history.missing(newest, Math.max(0, oldest));
    if (!holes.length) return;
    void this.enqueue(holes);
  }

  dispose(): void {
    if (this.dead) return;
    this.dead = true;
    this.queue = [];
    this.abort.abort();
    clearTimeout(this.idleTimer);
    this.closeDecoder();
  }

  private async enqueue(holes: number[]): Promise<void> {
    if (!this.source) {
      try {
        this.source = await this.host.source();
      } catch {
        this.source = null;
      }
      if (this.dead) return;
      if (!this.source) {
        this.sourceFailed = true;
        return;
      }
    }
    const segs = this.source.segments;
    const now = this.host.now();
    for (const slot of holes) {
      const k = segmentAt(segs, slot * this.history.step);
      const last = this.attempted.get(k);
      if (this.queue.includes(k) || (last !== undefined && now - last < RETRY_AFTER_MS)) continue;
      this.queue.push(k);
    }
    this.queue.sort((a, b) => b - a);
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.running || this.dead) return;
    this.running = true;
    clearTimeout(this.idleTimer);
    try {
      while (!this.dead && this.queue.length) {
        const k = this.queue.shift()!;
        this.attempted.set(k, this.host.now());
        if (!(await this.decodeSegment(k))) break;
      }
    } finally {
      this.running = false;
      // Idle: release the decoder (hardware decoders are a shared resource) — after a grace period, so
      // the next burst of holes reuses it.
      if (!this.queue.length && !this.dead) {
        clearTimeout(this.idleTimer);
        this.idleTimer = setTimeout(() => this.closeDecoder(), IDLE_CLOSE_MS);
      }
    }
  }

  /** False when the backfill had to stop (disposed, or the decoder failed). */
  private async decodeSegment(k: number): Promise<boolean> {
    const source = this.source!;
    const seg = source.segments[k];
    const end = seg.start + seg.duration;
    const step = this.history.step;
    // Holes in this segment, checked now (capture may have filled some meanwhile).
    const holes = this.history.missing(end - 1e-6, seg.start).filter((slot) => segmentAt(source.segments, slot * step) === k);
    if (!holes.length) return true;

    let bytes: Uint8Array;
    try {
      this.fetched.push(k);
      bytes = await this.host.fetchSegment(seg, this.abort.signal);
    } catch {
      return !this.dead; // a failed fetch skips the segment; a later request may retry it
    }
    if (this.dead) return false;
    let samples: Sample[];
    try {
      samples = parseFragment(bytes, source.init, seg.offset);
    } catch {
      return true;
    }
    if (!samples.length || !samples[0].key) return true;

    // Each empty slot takes its first frame: the earliest sample at or after the slot's start.
    const order = samples.map((_, i) => i).sort((a, b) => samples[a].pts - samples[b].pts);
    const want = new Map<number, number>();
    let lastIndex = -1;
    for (const slot of holes) {
      const startAt = slot * step - 1e-6;
      const i = order.find((j) => samples[j].pts >= startAt);
      if (i === undefined || this.history.slotOf(samples[i].pts) !== slot) continue;
      want.set(us(samples[i].pts), samples[i].pts);
      lastIndex = Math.max(lastIndex, i);
    }
    if (lastIndex < 0) return true;

    try {
      if (!this.decoder) {
        this.decoder = this.host.createDecoder(source.config, this.onOutput, () => this.closeDecoder());
        this.decodersCreated++;
      }
      this.want = want;
      for (let i = 0; i <= lastIndex; i++) {
        while (this.decoder && this.decoder.decodeQueueSize >= MAX_DECODE_QUEUE) await this.decoder.waitForQueue();
        if (this.dead || !this.decoder) return false;
        const s = samples[i];
        this.decoder.decode({ type: s.key ? 'key' : 'delta', timestamp: us(s.pts), duration: us(s.duration), data: s.data });
      }
      await this.decoder.flush();
    } catch {
      this.closeDecoder();
      return !this.dead;
    } finally {
      this.want = null;
    }
    return !this.dead;
  }

  private onOutput = (frame: FrameLike): void => {
    const time = this.want?.get(frame.timestamp ?? NaN);
    if (this.dead || time === undefined) {
      frame.close();
      return;
    }
    this.want!.delete(frame.timestamp!);
    let picture: Picture;
    try {
      picture = this.host.retain(frame);
    } catch {
      frame.close();
      return;
    }
    this.history.put(time, picture);
  };

  private closeDecoder(): void {
    try {
      this.decoder?.close();
    } catch {
      // already closed by an error
    }
    this.decoder = null;
  }
}
