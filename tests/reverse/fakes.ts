/**
 * Test doubles for Reverse Warp: a manual clock, pictures and decoded frames that track their own
 * closing, a WebCodecs-like decoder, and real HLS ladders read from disk (synthetic test media,
 * scripts/test-media.mjs).
 */
import { readFileSync } from 'node:fs';
import type { BackfillHost, ChunkInit, DecoderLike, FrameLike, ReverseSource } from '../../src/engine/reverse/backfill';
import { parseInit } from '../../src/engine/reverse/fmp4';
import { parseMediaPlaylist, type MediaPlaylist } from '../../src/engine/reverse/hls';
import { FrameHistory, type Picture } from '../../src/engine/reverse/history';

export const MEDIA_DIR = new URL('../fixtures/media/', import.meta.url);

export interface Rendition {
  file: Uint8Array;
  playlist: MediaPlaylist;
  source: ReverseSource;
}

export function loadRendition(id: string, rung: string): Rendition {
  const dir = new URL(`${id}/hls/`, MEDIA_DIR);
  const file = new Uint8Array(readFileSync(new URL(`${rung}.mp4`, dir)));
  const playlist = parseMediaPlaylist(readFileSync(new URL(`${rung}.m3u8`, dir), 'utf8'), `http://test/${id}/hls/${rung}.m3u8`)!;
  const { offset, length } = playlist.init;
  const init = parseInit(file.subarray(offset, offset + length))!;
  return { file, playlist, source: { init, segments: playlist.segments, config: { codec: init.codec } } };
}

export class FakePicture implements Picture {
  closed = false;
  constructor(readonly time: number) {}
  close() {
    if (this.closed) throw new Error(`picture ${this.time} closed twice`);
    this.closed = true;
  }
}

/** The reverse step of the shipped tuning: 10× at 30 frames per second. */
export const STEP = 10 / 30;

/** A history holding one picture per slot of [from, to], timed like 30 fps playback copies. */
export function filledHistory(fromTime: number, toTime: number, capacity = 61, step = STEP) {
  const history = new FrameHistory(step, capacity);
  const pictures: FakePicture[] = [];
  for (let k = Math.floor(toTime / step + 1e-6); k <= Math.floor(fromTime / step + 1e-6); k++) {
    // The first 30 fps frame at or after the slot's start.
    const time = Math.ceil(k * step * 30 - 1e-6) / 30 || 0; // never -0
    const p = new FakePicture(time);
    pictures.push(p);
    history.put(time, p);
  }
  return { history, pictures };
}

/** Animation frames on a clock the test advances. */
export class FakeTime {
  now = 0;
  private id = 0;
  private rafs = new Map<number, (now: number) => void>();

  requestFrame = (cb: (now: number) => void) => {
    const id = ++this.id;
    this.rafs.set(id, cb);
    return id;
  };

  cancelFrame = (id: number) => {
    this.rafs.delete(id);
  };

  get pendingFrames(): number {
    return this.rafs.size;
  }

  /** One display refresh, then let promises settle. */
  async tick(ms = 1000 / 60): Promise<void> {
    this.now += ms;
    const due = [...this.rafs.values()];
    this.rafs.clear();
    for (const cb of due) cb(this.now);
    await settle();
  }
}

/** Let every pending promise chain run. */
export function settle(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

export async function drive(time: FakeTime, done: () => boolean, maxMs = 15000): Promise<void> {
  const end = time.now + maxMs;
  while (!done() && time.now < end) await time.tick();
}

export class FakeFrame implements FrameLike {
  closed = false;
  constructor(readonly timestamp: number) {}
  close() {
    this.closed = true;
  }
}

/** Decodes "instantly": flush outputs every queued chunk as a frame, in presentation order. */
export class FakeDecoder implements DecoderLike {
  decodeQueueSize = 0;
  closed = false;
  decodedChunks: ChunkInit[] = [];
  private queue: ChunkInit[] = [];
  /** Like VideoDecoder: the first chunk after configure / flush must be a keyframe. */
  private pendingKey = true;

  constructor(
    private readonly output: (f: FrameLike) => void,
    readonly error: (e: unknown) => void,
    private readonly frames: FakeFrame[],
  ) {}

  decode(chunk: ChunkInit) {
    if (this.closed) throw new Error('InvalidStateError: closed');
    if (this.pendingKey && chunk.type !== 'key') throw new Error('DataError: key frame required');
    this.pendingKey = false;
    this.queue.push(chunk);
    this.decodedChunks.push(chunk);
  }

  async flush() {
    await Promise.resolve();
    if (this.closed) throw new Error('AbortError');
    const q = this.queue.sort((a, b) => a.timestamp - b.timestamp);
    this.queue = [];
    this.pendingKey = true;
    for (const c of q) {
      const f = new FakeFrame(c.timestamp);
      this.frames.push(f);
      this.output(f);
    }
  }

  close() {
    this.closed = true;
  }

  waitForQueue() {
    return Promise.resolve();
  }
}

export interface BackfillLog {
  host: BackfillHost;
  fetches: number[];
  decoders: FakeDecoder[];
  frames: FakeFrame[];
  pictures: FakePicture[];
}

/** A backfill host over a real rendition; `gate(segment)` may hold a fetch (network delay or failure). */
export function backfillHost(rendition: Rendition | null, gate?: (segment: number) => Promise<void> | undefined): BackfillLog {
  const log: BackfillLog = { host: null!, fetches: [], decoders: [], frames: [], pictures: [] };
  log.host = {
    source: () => Promise.resolve(rendition?.source ?? null),
    async fetchSegment(segment, signal) {
      const index = rendition!.playlist.segments.indexOf(segment);
      log.fetches.push(index);
      await gate?.(index);
      if (signal.aborted) throw new Error('AbortError');
      return rendition!.file.subarray(segment.offset, segment.offset + segment.length);
    },
    createDecoder(_config, output, error) {
      const d = new FakeDecoder(output, error, log.frames);
      log.decoders.push(d);
      return d;
    },
    retain(frame) {
      frame.close();
      const p = new FakePicture((frame.timestamp ?? 0) / 1e6);
      log.pictures.push(p);
      return p;
    },
    now: () => performance.now(),
  };
  return log;
}
