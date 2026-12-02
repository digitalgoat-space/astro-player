/**
 * Browser side of Reverse Warp: the frame history and its two producers, the reverse surface (a
 * <canvas> over the <video>, ReverseSurface.tsx) and the backend the temporal engine drives.
 *
 * - CAPTURE (the normal source of frames): while the player shows frames — playing, warping
 *   forward, or a paused seek — each one that opens an empty history slot is copied from the
 *   <video> into an ImageBitmap (≤ `maxHeight`) on requestVideoFrameCallback. That is about 3
 *   copies per media second: no decoder, no download — the frames the player already decoded.
 * - BACKFILL (only for holes): after a seek settles, or when a reverse run reaches a hole, the
 *   frames behind the playhead that were never shown are decoded in the background (backfill.ts).
 *
 * A reverse run (playback.ts) only reads the history, so with the frames already there a press
 * makes no request, starts no decoder and draws its first frame at once.
 */
import { Backfill, type DecoderLike, type FrameLike, type ReverseSource } from './backfill';
import { parseInit } from './fmp4';
import { equivalentHeight, parseMediaPlaylist, parseMultivariant, pickVariant, type Variant } from './hls';
import { FrameHistory, type Picture } from './history';
import { ReversePlayback } from './playback';
import { isProgressive } from '../../config';

/** What the engine holds of a run. */
export interface ReverseRunHandle {
  extend(to: number): void;
  /** Media time of the frame on screen. */
  shownTime(): number;
  /** The reverse clock's media position. */
  position(): number;
  /** Media time of the frame the run will end on (what the video should land on). */
  landingTime(): number;
  dispose(): void;
}

export interface ReverseRunCallbacks {
  onProgress(position: number): void;
  onBuffering(on: boolean): void;
  onArrive(): void;
  /** The frames to go on didn't come in time. */
  onStall(): void;
}

export type ReleaseWhen = 'now' | 'landed' | 'playing';

/** What the engine needs from the reverse surface. */
export interface ReverseBackend {
  /** The frame history can be filled in this browser. */
  available(): boolean;
  /** Start a run; null when there is nothing to show and nothing to fill it with. */
  start(from: number, to: number, cb: ReverseRunCallbacks): ReverseRunHandle | null;
  /**
   * Hand the picture back to the <video> — the reverse frame stays on screen until then, so the
   * picture never blanks or shows a stale frame:
   * - 'now': at once (source change, teardown);
   * - 'landed': once the video shows its current position (a seek in flight has settled) — for a
   *   video that stays paused;
   * - 'playing': once the video presents a frame while playing — for a video that resumes.
   * `done` runs when the picture is back (in the same frame callback), unless a newer release or run
   * took over the surface first.
   */
  release(when: ReleaseWhen, done?: () => void): void;
  dispose(): void;
}

export interface ReverseTuning {
  /** Reverse speed (×) and frames shown per second of it: slots are rate / fps seconds apart. */
  rate: number;
  fps: number;
  /** Seconds of history kept around the playhead. */
  historySeconds: number;
  /** Tallest copy kept (px): the history's memory bound is capacity × this frame size. */
  maxHeight: number;
  /** Seconds behind the playhead filled in after a seek (one reverse warp). */
  span: number;
  lookahead: number;
  stallMs: number;
  bufferingDelayMs: number;
}

type FrameVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export function captureSupported(): boolean {
  return typeof OffscreenCanvas === 'function' && typeof OffscreenCanvas.prototype.transferToImageBitmap === 'function';
}

export function decodeSupported(): boolean {
  return typeof VideoDecoder === 'function' && typeof EncodedVideoChunk === 'function';
}

/** A byte range, required to come back as 206: a server ignoring Range would send the whole rendition. */
async function fetchRange(uri: string, offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array> {
  const res = await fetch(uri, { headers: { Range: `bytes=${offset}-${offset + length - 1}` }, signal });
  if (res.status !== 206) {
    void res.body?.cancel();
    throw new Error(`Range request answered ${res.status}`);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength < length) throw new Error('Short range response');
  return bytes.byteLength === length ? bytes : bytes.subarray(0, length);
}

async function fetchText(uri: string): Promise<string> {
  const res = await fetch(uri);
  if (!res.ok) throw new Error(`${uri}: ${res.status}`);
  return res.text();
}

/** Playlist, init segment and decoder support for the backfill's rendition (once per player). */
async function loadSource(masterUrl: string, maxHeight: number): Promise<ReverseSource | null> {
  const variant: Variant | null = pickVariant(parseMultivariant(await fetchText(masterUrl), masterUrl), maxHeight, maxHeight);
  if (!variant) return null;
  const playlist = parseMediaPlaylist(await fetchText(variant.uri), variant.uri);
  if (!playlist) return null;
  const { init: map } = playlist;
  const init = parseInit(await fetchRange(map.uri, map.offset, map.length));
  if (!init) return null;
  const config: VideoDecoderConfig = {
    codec: init.codec,
    description: init.description,
    codedWidth: init.width,
    codedHeight: init.height,
    optimizeForLatency: true,
  };
  const support = await VideoDecoder.isConfigSupported(config);
  return support.supported ? { init, segments: playlist.segments, config } : null;
}

/** One reusable scratch canvas: drawing then transferring leaves it ready for the next copy. */
function frameCopier() {
  let scratch: OffscreenCanvas | null = null;
  let ctx: OffscreenCanvasRenderingContext2D | null = null;
  return (source: CanvasImageSource, w: number, h: number): ImageBitmap => {
    if (!scratch || scratch.width !== w || scratch.height !== h) {
      scratch = new OffscreenCanvas(w, h);
      ctx = scratch.getContext('2d', { alpha: false });
    }
    if (!ctx) throw new Error('No 2D context');
    ctx.drawImage(source, 0, 0, w, h);
    return scratch.transferToImageBitmap();
  };
}

/** Size a kept frame is copied at: at most `maxHeight` as its 16:9-equivalent size (a scope picture keeps 16:9's pixel budget). */
function capSize(width: number, height: number, maxHeight: number): [number, number] {
  const scale = Math.min(1, maxHeight / equivalentHeight(width, height));
  return [Math.round(width * scale), Math.round(height * scale)];
}

/**
 * Copy shown frames into the history. With requestVideoFrameCallback each presented frame is
 * seen with its exact media time; without it, timeupdate / seeked give a coarser fill.
 */
function startCapture(video: FrameVideo, history: FrameHistory, maxHeight: number, blocked: () => boolean): () => void {
  const copy = frameCopier();
  let stopped = false;
  const grab = (time: number) => {
    if (stopped || blocked() || document.hidden || history.has(history.slotOf(time))) return;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
    const [w, h] = capSize(vw, vh, maxHeight);
    try {
      history.put(time, copy(video, w, h));
    } catch {
      // A frame that can't be drawn is simply not kept.
    }
  };

  if (typeof video.requestVideoFrameCallback === 'function') {
    let handle = 0;
    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      if (stopped) return;
      grab(meta.mediaTime);
      handle = video.requestVideoFrameCallback!(onFrame);
    };
    handle = video.requestVideoFrameCallback(onFrame);
    return () => {
      stopped = true;
      video.cancelVideoFrameCallback?.(handle);
    };
  }
  const onTime = () => grab(video.currentTime);
  video.addEventListener('timeupdate', onTime);
  video.addEventListener('seeked', onTime);
  return () => {
    stopped = true;
    video.removeEventListener('timeupdate', onTime);
    video.removeEventListener('seeked', onTime);
  };
}

/**
 * Longest the surface waits for the video before handing the picture back anyway (a video that never
 * presents a frame — playback blocked — must not stay hidden behind the last reverse frame).
 */
const RELEASE_TIMEOUT_MS = { landed: 1500, playing: 4000 } as const;
/**
 * A seek has settled when no other follows for this long (ms): then the gap behind it is filled.
 * Short, so a press soon after a seek finds the frames; long enough that scrubbing doesn't fetch.
 */
const SETTLE_MS = 350;

export function createReverseBackend({
  canvas,
  video,
  src,
  tuning,
  onFrame,
}: {
  canvas: HTMLCanvasElement;
  video: HTMLVideoElement;
  /** The multivariant playlist the player is playing (or a progressive file: no backfill). */
  src: string;
  tuning: ReverseTuning;
  /** A reverse frame was drawn (the ambient glow samples the surface then). */
  onFrame: () => void;
}): ReverseBackend {
  const t = tuning;
  const step = t.rate / t.fps;
  const history = new FrameHistory(step, Math.ceil(t.historySeconds / step) + 1);
  let run: ReversePlayback | null = null;
  history.focus = () => run?.position() ?? video.currentTime;

  const ctx = canvas.getContext('2d', { alpha: false });
  const present = (picture: Picture) => {
    const bitmap = picture as ImageBitmap;
    if (!ctx) return;
    // Setting a dimension reallocates the backing store, so only when it changes.
    if (canvas.width !== bitmap.width) canvas.width = bitmap.width;
    if (canvas.height !== bitmap.height) canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);
    canvas.toggleAttribute('data-active', true);
    onFrame();
  };

  const stopCapture = startCapture(video, history, t.maxHeight, () => run !== null || canvas.hasAttribute('data-active'));

  const masterUrl = new URL(src, document.baseURI).href;
  let source: Promise<ReverseSource | null> | null = null;
  const copy = frameCopier();
  // Backfill reads HLS playlists: a progressive file plays back from the captured history only
  const backfill = !isProgressive(src) && decodeSupported()
    ? new Backfill(history, {
        source: () => {
          source ??= loadSource(masterUrl, t.maxHeight).catch(() => {
            source = null; // a network failure is retried by the next request
            return null;
          });
          return source;
        },
        fetchSegment: (segment, signal) => fetchRange(segment.uri, segment.offset, segment.length, signal),
        createDecoder(config, output, error): DecoderLike {
          const decoder = new VideoDecoder({ output, error });
          decoder.configure(config);
          return {
            get decodeQueueSize() {
              return decoder.decodeQueueSize;
            },
            decode: (c) => decoder.decode(new EncodedVideoChunk(c)),
            flush: () => decoder.flush(),
            close: () => {
              if (decoder.state !== 'closed') decoder.close();
            },
            waitForQueue: () =>
              new Promise<void>((resolve) => {
                // `dequeue` where supported; the timer covers engines without it.
                const done = () => {
                  clearTimeout(timer);
                  decoder.removeEventListener('dequeue', done);
                  resolve();
                };
                const timer = setTimeout(done, 8);
                decoder.addEventListener('dequeue', done);
              }),
          };
        },
        // Decoders have a small pool of output frames and stall when they're held: copy, then close.
        retain(frame: FrameLike): Picture {
          const f = frame as VideoFrame;
          try {
            return copy(f, ...capSize(f.displayWidth, f.displayHeight, t.maxHeight));
          } finally {
            f.close();
          }
        },
        now: () => performance.now(),
      })
    : null;

  // Preparation: once a seek has settled, fill the span behind the playhead that playback never
  // showed — in the background, before any press. (Playing from the start fills it by capture; the
  // page load itself fetches nothing.)
  let settleTimer: ReturnType<typeof setTimeout> | undefined;
  const settle = () => {
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      if (run) return;
      const at = video.currentTime;
      backfill?.request(at, at - t.span - step);
    }, SETTLE_MS);
  };
  video.addEventListener('seeked', settle);

  let token = 0;
  let pending: (() => void) | null = null;
  let disposed = false;
  const cancelPending = () => {
    pending?.();
    pending = null;
  };

  return {
    available: () => !disposed && captureSupported(),

    start(from, to, cb) {
      const top = history.slotOf(from);
      const canFill = backfill !== null;
      if (!canFill && !history.has(top) && !history.has(top - 1)) return null;
      token++;
      cancelPending();
      clearTimeout(settleTimer); // a run's own landing seek isn't a settle
      const playback = new ReversePlayback(
        history,
        { from, to, rate: t.rate, lookahead: t.lookahead, stallMs: t.stallMs, bufferingDelayMs: t.bufferingDelayMs, canFill },
        {
          present: (f) => present(f.picture),
          requestFrame: (fn) => requestAnimationFrame(fn),
          cancelFrame: (h) => cancelAnimationFrame(h),
          now: () => performance.now(),
        },
        {
          onProgress: cb.onProgress,
          onBuffering: cb.onBuffering,
          onArrive: cb.onArrive,
          onStall: cb.onStall,
          onNeed: (newest, oldest) => backfill?.request(newest, oldest),
        },
      );
      run = playback;
      return {
        extend: (next) => playback.extend(next),
        shownTime: () => playback.shownTime(),
        position: () => playback.position(),
        landingTime: () => playback.landingTime(),
        dispose: () => {
          playback.dispose();
          if (run === playback) run = null;
        },
      };
    },

    release(when, done) {
      const mine = ++token;
      cancelPending();
      const hide = () => {
        cancelPending();
        if (mine !== token) return;
        canvas.toggleAttribute('data-active', false);
        done?.();
      };
      if (!canvas.hasAttribute('data-active')) {
        done?.();
        return;
      }
      if (when === 'now') {
        hide();
        return;
      }
      const v = video as FrameVideo;
      let raf = 0;
      let vfc = 0;
      // Two animation frames let the compositor show the landed video frame first.
      const afterFrames = () => {
        raf = requestAnimationFrame(() => (raf = requestAnimationFrame(hide)));
      };
      const timer = setTimeout(hide, RELEASE_TIMEOUT_MS[when]);
      const cleanups = [() => clearTimeout(timer), () => cancelAnimationFrame(raf)];
      pending = () => cleanups.forEach((f) => f());

      if (when === 'landed') {
        if (video.seeking) {
          video.addEventListener('seeked', afterFrames, { once: true });
          cleanups.push(() => video.removeEventListener('seeked', afterFrames));
        } else afterFrames();
        return;
      }
      // 'playing': hidden in the frame callback of the first frame presented while playing, so that
      // very frame replaces the reverse picture — not the paused landing frame, not a blank.
      if (typeof v.requestVideoFrameCallback === 'function') {
        const onFrame = () => {
          if (!video.paused && !video.seeking) hide();
          else vfc = v.requestVideoFrameCallback!(onFrame);
        };
        vfc = v.requestVideoFrameCallback(onFrame);
        cleanups.push(() => v.cancelVideoFrameCallback?.(vfc));
        return;
      }
      const onPlaying = () => afterFrames();
      video.addEventListener('playing', onPlaying, { once: true });
      cleanups.push(() => video.removeEventListener('playing', onPlaying));
    },

    dispose() {
      disposed = true;
      token++;
      cancelPending();
      clearTimeout(settleTimer);
      video.removeEventListener('seeked', settle);
      run?.dispose();
      run = null;
      stopCapture();
      backfill?.dispose();
      history.clear();
      canvas.toggleAttribute('data-active', false);
    },
  };
}
