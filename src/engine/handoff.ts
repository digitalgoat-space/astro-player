/**
 * Warp → normal playback handoff measurement.
 *
 * From the moment a warp completes (its last warp frame is on screen) to the first frame of normal
 * playback that is followed by uninterrupted playback: `frames` consecutive presented frames at the
 * normal speed (not paused, not seeking, not the warp rate, media time advancing), with no `waiting`
 * event and no gap longer than `maxGapMs` between them. A stall inside the run restarts it, so a
 * frame that is shown and then stalls doesn't count. A completed seek alone never counts as ready.
 *
 * Frames are observed with requestVideoFrameCallback (each callback is a frame handed to the
 * compositor); without it the handoff is reported as unmeasurable rather than estimated.
 */

export interface HandoffSample {
  direction: 'forward' | 'reverse';
  /** performance.now() when the warp completed. */
  completeAt: number;
  /** performance.now() of the first frame of the uninterrupted run, or null. */
  firstFrameAt: number | null;
  /** firstFrameAt − completeAt. */
  ms: number | null;
  /** Runs restarted by a stall or `waiting` before playback settled. */
  interruptions: number;
  outcome: 'ok' | 'timeout' | 'cancelled' | 'unmeasurable';
}

export interface HandoffOptions {
  /** Consecutive frames that make playback "uninterrupted". */
  frames: number;
  /** A longer gap (ms) between two presented frames is an interruption. */
  maxGapMs: number;
  timeoutMs: number;
  /** Frames presented at this rate are still the warp. */
  warpRate: number;
}

interface FrameMeta {
  mediaTime: number;
}

type MeasuredVideo = Pick<HTMLVideoElement, 'paused' | 'seeking' | 'playbackRate' | 'addEventListener' | 'removeEventListener'> & {
  requestVideoFrameCallback?: (cb: (now: number, meta: FrameMeta) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export const HANDOFF_DEFAULTS: Omit<HandoffOptions, 'warpRate'> = { frames: 15, maxGapMs: 200, timeoutMs: 10000 };

/** Start measuring; `done` is called exactly once. Returns a canceller (reports 'cancelled'). */
export function measureHandoff(
  video: MeasuredVideo,
  direction: HandoffSample['direction'],
  completeAt: number,
  opts: HandoffOptions,
  done: (sample: HandoffSample) => void,
): () => void {
  let finished = false;
  let runStart: number | null = null;
  let runFrames = 0;
  let lastAt = 0;
  let lastMedia = -Infinity;
  let interruptions = 0;
  let handle = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const finish = (outcome: HandoffSample['outcome'], firstFrameAt: number | null) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    video.removeEventListener('waiting', onWaiting);
    if (handle) video.cancelVideoFrameCallback?.(handle);
    done({ direction, completeAt, firstFrameAt, ms: firstFrameAt === null ? null : firstFrameAt - completeAt, interruptions, outcome });
  };

  const reset = () => {
    if (runStart !== null) interruptions++;
    runStart = null;
    runFrames = 0;
  };

  const onWaiting = () => reset();

  const onFrame = (now: number, meta: FrameMeta) => {
    if (finished) return;
    const normal = !video.paused && !video.seeking && video.playbackRate !== opts.warpRate && meta.mediaTime > lastMedia;
    lastMedia = meta.mediaTime;
    if (!normal) {
      if (runStart !== null) reset();
    } else {
      if (runStart !== null && now - lastAt > opts.maxGapMs) reset();
      runStart ??= now;
      runFrames++;
      lastAt = now;
      if (runFrames >= opts.frames) {
        finish('ok', runStart);
        return;
      }
    }
    handle = video.requestVideoFrameCallback!(onFrame);
  };

  if (typeof video.requestVideoFrameCallback !== 'function') {
    queueMicrotask(() => finish('unmeasurable', null));
    return () => undefined;
  }
  timer = setTimeout(() => finish('timeout', null), opts.timeoutMs);
  video.addEventListener('waiting', onWaiting);
  handle = video.requestVideoFrameCallback(onFrame);
  return () => finish('cancelled', null);
}
