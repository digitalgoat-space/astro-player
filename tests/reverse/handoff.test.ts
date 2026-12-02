/** The warp → playback handoff meter, on a fake video that presents frames on demand. */
import { describe, expect, it } from 'vitest';
import { HANDOFF_DEFAULTS, measureHandoff, type HandoffSample } from '../../src/engine/handoff';

export class FrameVideo extends EventTarget {
  paused = false;
  seeking = false;
  playbackRate = 1;
  private callbacks = new Map<number, (now: number, meta: { mediaTime: number }) => void>();
  private id = 0;
  requestVideoFrameCallback(cb: (now: number, meta: { mediaTime: number }) => void) {
    this.callbacks.set(++this.id, cb);
    return this.id;
  }
  cancelVideoFrameCallback(id: number) {
    this.callbacks.delete(id);
  }
  /** Present one frame: every pending callback runs once. */
  present(now: number, mediaTime: number) {
    const due = [...this.callbacks.values()];
    this.callbacks.clear();
    due.forEach((cb) => cb(now, { mediaTime }));
  }
  get pending() {
    return this.callbacks.size;
  }
}

const OPTS = { ...HANDOFF_DEFAULTS, warpRate: 10 };
const FRAME = 1000 / 30;

function start(video: FrameVideo, completeAt = 1000, opts = OPTS) {
  const results: HandoffSample[] = [];
  const cancel = measureHandoff(video as unknown as HTMLVideoElement, 'reverse', completeAt, opts, (s) => results.push(s));
  return { results, cancel };
}

/** Present `n` playing frames from `at`, one every `every` ms. */
function play(video: FrameVideo, at: number, media: number, n: number, every = FRAME) {
  for (let i = 0; i < n; i++) video.present(at + i * every, media + i / 30);
  return at + n * every;
}

describe('handoff meter', () => {
  it('times warp completion → the first frame of 15 uninterrupted normal frames', () => {
    const video = new FrameVideo();
    const { results } = start(video, 1000);
    play(video, 1040, 40, 15);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ outcome: 'ok', firstFrameAt: 1040, ms: 40, interruptions: 0 });
    expect(video.pending).toBe(0);
  });

  it('does not count the paused landing frame: a settled seek is not playback', () => {
    const video = new FrameVideo();
    video.paused = true;
    const { results } = start(video, 1000);
    video.present(1010, 40); // the landed frame, still paused
    video.paused = false;
    play(video, 1100, 40.03, 15);
    expect(results[0].firstFrameAt).toBe(1100);
  });

  it('a stall after the first frames restarts the run, and counts as an interruption', () => {
    const video = new FrameVideo();
    const { results } = start(video, 1000);
    let t = play(video, 1020, 40, 5);
    video.dispatchEvent(new Event('waiting'));
    t = play(video, t + 300, 40.2, 15);
    expect(results[0]).toMatchObject({ outcome: 'ok', interruptions: 1 });
    expect(results[0].firstFrameAt).toBeGreaterThan(1300);
  });

  it('a gap longer than 200 ms between frames is an interruption too', () => {
    const video = new FrameVideo();
    const { results } = start(video, 1000);
    const t = play(video, 1020, 40, 4);
    play(video, t + 250, 40.15, 15);
    expect(results[0].interruptions).toBe(1);
    expect(results[0].firstFrameAt).toBe(t + 250);
  });

  it('frames still at the warp rate are the warp, not normal playback', () => {
    const video = new FrameVideo();
    video.playbackRate = 10;
    const { results } = start(video, 1000);
    play(video, 1000, 50, 10);
    expect(results).toHaveLength(0);
    video.playbackRate = 1;
    play(video, 1400, 51, 15);
    expect(results[0].firstFrameAt).toBe(1400);
  });

  it('reports a timeout when playback never settles, unmeasurable without frame callbacks, and stops on cancel', async () => {
    const video = new FrameVideo();
    const a = start(video, 0, { ...OPTS, timeoutMs: 30 });
    await new Promise((r) => setTimeout(r, 60));
    expect(a.results[0]).toMatchObject({ outcome: 'timeout', ms: null });

    const plain = Object.assign(new EventTarget(), { paused: false, seeking: false, playbackRate: 1 });
    const results: HandoffSample[] = [];
    measureHandoff(plain as unknown as HTMLVideoElement, 'forward', 0, OPTS, (s) => results.push(s));
    await Promise.resolve();
    expect(results[0].outcome).toBe('unmeasurable');

    const c = start(new FrameVideo());
    c.cancel();
    c.cancel();
    expect(c.results).toEqual([expect.objectContaining({ outcome: 'cancelled' })]);
  });
});
