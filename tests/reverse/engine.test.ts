/**
 * TemporalEngine's warp state machine with a fake media element / store and a fake reverse
 * backend: Reverse Warp (one hidden seek, the HUD / glyph hold, interruptions, fallback, source
 * changes, stacking) and Forward Warp's target preparation.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ReleaseWhen, ReverseBackend, ReverseRunCallbacks } from '../../src/engine/reverse/browser';
import { TemporalEngine, type TemporalStore } from '../../src/engine/TemporalEngine';

beforeAll(() => {
  const g = globalThis as Record<string, unknown>;
  g.HTMLMediaElement ??= { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3, HAVE_ENOUGH_DATA: 4 };
  g.document ??= Object.assign(new EventTarget(), { hidden: false });
  g.requestAnimationFrame ??= (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 16) as unknown as number;
  g.cancelAnimationFrame ??= (id: number) => clearTimeout(id);
});

class FakeMedia extends EventTarget {
  currentTime = 50;
  duration = 100;
  paused = false;
  playbackRate = 1;
  readyState = 4;
  seeking = false;
  ended = false;
  bufferedEnd = 100;
  get buffered() {
    return { length: 1, start: () => 0, end: () => this.bufferedEnd };
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
  // requestVideoFrameCallback, presented on demand (the handoff meter)
  private frameCallbacks: ((now: number, meta: { mediaTime: number }) => void)[] = [];
  requestVideoFrameCallback(cb: (now: number, meta: { mediaTime: number }) => void) {
    this.frameCallbacks.push(cb);
    return this.frameCallbacks.length;
  }
  cancelVideoFrameCallback() {}
  present(now: number) {
    const due = this.frameCallbacks;
    this.frameCallbacks = [];
    due.forEach((cb) => cb(now, { mediaTime: this.currentTime }));
    this.currentTime += 1 / 30;
  }
}

function fakeStore(m: FakeMedia) {
  const calls: string[] = [];
  const store: TemporalStore = {
    play() {
      calls.push('play');
      if (m.paused) {
        m.paused = false;
        m.fire('play');
      }
      return Promise.resolve();
    },
    pause() {
      calls.push('pause');
      if (!m.paused) {
        m.paused = true;
        m.fire('pause');
      }
    },
    seek(t) {
      calls.push(`seek:${t}`);
      m.currentTime = t;
      m.fire('seeking');
      m.fire('seeked');
      return Promise.resolve(t);
    },
    setPlaybackRate(r) {
      calls.push(`rate:${r}`);
      m.playbackRate = r;
      m.fire('ratechange');
    },
  };
  return { store, calls };
}

class FakeRun {
  disposed = false;
  shown: number;
  landing: number;
  extended: number[] = [];
  constructor(
    readonly from: number,
    public to: number,
    readonly cb: ReverseRunCallbacks,
  ) {
    this.shown = from;
    this.landing = to;
  }
  extend(to: number) {
    this.extended.push(to);
    this.to = to;
    this.landing = to;
  }
  shownTime() {
    return this.shown;
  }
  position() {
    return this.shown;
  }
  landingTime() {
    return this.landing;
  }
  dispose() {
    this.disposed = true;
  }
  /** What a real run does at its end: the landing frame is on screen, then onArrive. */
  arrive() {
    this.shown = this.landing;
    this.cb.onArrive();
  }
}

function fakeBackend({ available = true, canStart = true } = {}) {
  const runs: FakeRun[] = [];
  const releases: ReleaseWhen[] = [];
  let handedBack: (() => void) | undefined;
  /** The surface's handoff frame: the video presented its first playing frame. */
  const frame = () => {
    const f = handedBack;
    handedBack = undefined;
    f?.();
  };
  const backend: ReverseBackend = {
    available: () => available,
    start(from, to, cb) {
      if (!canStart) return null;
      const r = new FakeRun(from, to, cb);
      runs.push(r);
      return r;
    },
    release: (when, done) => {
      releases.push(when);
      handedBack = done;
    },
    dispose() {},
  };
  return { backend, runs, releases, frame };
}

let engines: TemporalEngine[] = [];
afterEach(() => {
  engines.forEach((e) => e.dispose());
  engines = [];
});

function setup(opts: { available?: boolean; canStart?: boolean; withBackend?: boolean } = {}) {
  const media = new FakeMedia();
  const { store, calls } = fakeStore(media);
  const engine = new TemporalEngine({ fps: 30, fallbackFps: 30, warpRate: 10, warpSpan: 10 });
  engines.push(engine);
  engine.attach(store, media as unknown as HTMLVideoElement);
  const b = fakeBackend(opts);
  if (opts.withBackend !== false) engine.setReverseBackend(b.backend);
  return { media, store, calls, engine, ...b };
}

const seeks = (calls: string[]) => calls.filter((c) => c.startsWith('seek'));

describe('Reverse Warp: entering and landing', () => {
  it('starts from the frame history at once: pauses silently and seeks ONCE, to the landing frame, hidden', () => {
    const { engine, calls, runs, media } = setup();
    engine.warpBack({ hudHidden: true });
    expect(runs).toHaveLength(1);
    expect([runs[0].from, runs[0].to]).toEqual([50, 40]);
    expect(calls).toEqual(['pause', 'seek:40']);
    expect(media.paused).toBe(true);
    const snap = engine.getSnapshot();
    expect(snap.mode).toBe('warp-reverse'); // the pause didn't freeze, the seek didn't cancel
    expect(snap.warp).toMatchObject({ direction: 'reverse', from: 50, to: 40, progress: 0, buffering: false });
  });

  it('holds the play glyph, and a hidden HUD, while it holds a playing video paused', () => {
    const { engine } = setup();
    engine.warpBack({ hudHidden: true });
    expect(engine.getSnapshot()).toMatchObject({ reverseHold: true, hudHold: true });
  });

  it('a press with the HUD up holds only the glyph; a paused start holds nothing', () => {
    const a = setup();
    a.engine.warpBack();
    expect(a.engine.getSnapshot()).toMatchObject({ reverseHold: true, hudHold: false });
    const b = setup();
    b.store.pause();
    b.engine.warpBack({ hudHidden: true });
    expect(b.engine.getSnapshot()).toMatchObject({ reverseHold: false, hudHold: false });
  });

  it('lands without another seek, resumes playback and drops the hold on the handoff frame', async () => {
    const { engine, calls, runs, releases, frame } = setup();
    engine.warpBack({ hudHidden: true });
    runs[0].cb.onProgress(45);
    expect(engine.getSnapshot().warp?.progress).toBeCloseTo(0.5, 5);
    runs[0].shown = 40;
    runs[0].cb.onArrive();
    expect(seeks(calls)).toEqual(['seek:40']);
    expect(calls.at(-1)).toBe('play');
    // Playback was ready (seek settled, 4 s ahead buffered): the picture goes back on a playing frame.
    expect(releases).toEqual(['playing']);
    expect(runs[0].disposed).toBe(true);
    // Playing already, but the HUD stays as it was until that frame — no flash in between.
    expect(engine.getSnapshot()).toMatchObject({ mode: 'idle', reverseHold: true, hudHold: true });
    frame();
    expect(engine.getSnapshot()).toMatchObject({ reverseHold: false, hudHold: false });
    expect(engine.getSnapshot().pulse?.kind).toBe('warp-arrive');
  });

  it('started from a deliberate pause, it ends paused in the Freeze Field', () => {
    const { engine, store, runs } = setup();
    store.pause();
    expect(engine.getSnapshot().mode).toBe('frozen');
    engine.warpBack();
    expect(engine.getSnapshot().mode).toBe('warp-reverse');
    runs[0].shown = 40;
    runs[0].cb.onArrive();
    expect(engine.getSnapshot().mode).toBe('frozen');
    expect(engine.getSnapshot().frozenAt).toBe(40);
  });

  it('the timeline position follows the run, not the hidden seek', () => {
    const { engine, media, runs } = setup();
    engine.warpBack();
    runs[0].shown = 47.5;
    expect(media.currentTime).toBe(40);
    expect(engine.reversePosition()).toBe(47.5);
  });
});

describe('Reverse Warp: interruptions', () => {
  it('play during the run lands on the frame on screen and keeps playing', () => {
    const { engine, store, calls, runs } = setup();
    engine.warpBack({ hudHidden: true });
    runs[0].shown = 46.5;
    store.play();
    expect(engine.getSnapshot()).toMatchObject({ mode: 'idle', hudHold: false, reverseHold: false });
    expect(runs[0].disposed).toBe(true);
    expect(seeks(calls)).toEqual(['seek:40', 'seek:46.5']);
  });

  it("a user seek during the run wins (the engine's own seek doesn't count as one)", () => {
    const { engine, store, calls, runs, releases } = setup();
    engine.warpBack();
    expect(engine.getSnapshot().mode).toBe('warp-reverse');
    store.seek(80);
    expect(engine.getSnapshot().mode).toBe('idle');
    expect(runs[0].disposed).toBe(true);
    expect(seeks(calls)).toEqual(['seek:40', 'seek:80']);
    expect(releases).toEqual(['landed']);
    expect(calls.at(-1)).toBe('play');
  });

  it('a speed picked during the run is kept, and the run goes on', () => {
    const { engine, store, runs } = setup();
    engine.warpBack();
    store.setPlaybackRate(1.5);
    expect(engine.getSnapshot().mode).toBe('warp-reverse');
    expect(runs[0].disposed).toBe(false);
  });

  it('a source change drops the run and the hold without playing', () => {
    const { engine, media, calls, runs, releases } = setup();
    engine.warpBack({ hudHidden: true });
    media.fire('emptied');
    expect(runs[0].disposed).toBe(true);
    expect(releases).toEqual(['now']);
    expect(calls).not.toContain('play');
    expect(engine.getSnapshot()).toMatchObject({ mode: 'idle', hudHold: false, reverseHold: false });
  });

  it('unmounting the surface cancels the run; dispose too', () => {
    const a = setup();
    a.engine.warpBack();
    a.engine.setReverseBackend(null);
    expect(a.runs[0].disposed).toBe(true);
    const b = setup();
    b.engine.warpBack();
    b.engine.dispose();
    expect(b.runs[0].disposed).toBe(true);
  });

  it('a run reporting after it was replaced has no effect', () => {
    const { engine, store, calls, runs } = setup();
    engine.warpBack();
    store.play();
    engine.warpBack();
    const before = [...calls];
    runs[0].cb.onArrive();
    runs[0].cb.onStall();
    expect(calls).toEqual(before);
    expect(engine.getSnapshot().mode).toBe('warp-reverse');
  });

  it('a hidden page lands the run on its target', () => {
    const { engine, calls, runs } = setup();
    engine.warpBack();
    runs[0].shown = 47;
    (document as unknown as { hidden: boolean }).hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    (document as unknown as { hidden: boolean }).hidden = false;
    expect(runs[0].disposed).toBe(true);
    expect(seeks(calls)).toEqual(['seek:40']);
    expect(calls.at(-1)).toBe('play');
  });
});

describe('Reverse Warp: boundaries, stacking, fallback', () => {
  it('at the very start it only pulses the boundary', () => {
    const { engine, media, runs, calls } = setup();
    media.currentTime = 0.1;
    engine.warpBack();
    expect(runs).toHaveLength(0);
    expect(calls).toEqual([]);
    expect(engine.getSnapshot().pulse?.kind).toBe('boundary');
  });

  it('clamps the target to the beginning of the video', () => {
    const { engine, media, runs, calls } = setup();
    media.currentTime = 6;
    engine.warpBack();
    expect(runs[0].to).toBe(0);
    expect(seeks(calls)).toEqual(['seek:0']);
  });

  it('a second press stacks 10 s with one more seek, down to the start', () => {
    const { engine, media, runs, calls } = setup();
    media.currentTime = 15;
    engine.warpBack();
    engine.warpBack();
    expect(runs).toHaveLength(1);
    expect(runs[0].extended).toEqual([0]);
    expect(seeks(calls)).toEqual(['seek:5', 'seek:0']);
    expect(engine.getSnapshot().warp).toMatchObject({ to: 0, stacks: 2 });
    engine.warpBack();
    expect(seeks(calls)).toHaveLength(2);
    expect(engine.getSnapshot().pulse?.kind).toBe('boundary');
  });

  it('without a frame history (no OffscreenCanvas) the press is the plain 10 s skip back', () => {
    const { engine, calls, runs } = setup({ available: false });
    engine.warpBack();
    expect(runs).toHaveLength(0);
    expect(calls).toEqual(['seek:40']);
    expect(engine.getSnapshot().mode).toBe('idle');
  });

  it('with nothing to show and nothing to fill it with, the press is the plain skip back', () => {
    const { engine, calls } = setup({ canStart: false });
    engine.warpBack();
    expect(calls).toEqual(['seek:40']);
    expect(engine.getSnapshot()).toMatchObject({ mode: 'idle', reverseHold: false });
  });

  it('a run whose frames never come lands where its seek already went, and plays on', () => {
    const { engine, calls, runs } = setup();
    engine.warpBack();
    runs[0].shown = 47;
    runs[0].cb.onStall();
    expect(seeks(calls)).toEqual(['seek:40']);
    expect(calls.at(-1)).toBe('play');
    expect(engine.getSnapshot().mode).toBe('idle');
    expect(engine.getSnapshot().announcement?.text).toMatch(/unavailable, skipped back/);
  });
});

describe('forward ⇄ reverse', () => {
  it('forward during a reverse run lands on the frame shown, then warps forward from there', () => {
    const { engine, calls, runs, frame } = setup();
    engine.warpBack();
    runs[0].shown = 44;
    engine.warp();
    expect(runs[0].disposed).toBe(true);
    expect(seeks(calls)).toEqual(['seek:40', 'seek:44']);
    expect(engine.getSnapshot().mode).toBe('warp-forward');
    expect(engine.getSnapshot().warp).toMatchObject({ direction: 'forward', from: 44, to: 54 });
    frame(); // the forward warp's first playing frame takes over from the reverse picture
    expect(engine.getSnapshot().reverseHold).toBe(false);
  });

  it('reverse during a forward warp restores the speed and reverses from the current position', () => {
    const { engine, media, runs } = setup();
    engine.warp();
    media.currentTime = 53;
    engine.warpBack();
    expect(engine.getSnapshot().mode).toBe('warp-reverse');
    expect(media.playbackRate).toBe(1);
    expect([runs[0].from, runs[0].to]).toEqual([53, 43]);
  });
});

describe('Forward Warp target preparation', () => {
  it('with the span already buffered it starts at 10× at once, without a seek or the reverse backend', () => {
    const { engine, media, calls, runs, releases } = setup();
    engine.warp();
    expect(engine.getSnapshot().mode).toBe('warp-forward');
    expect(media.playbackRate).toBe(10);
    expect(engine.getSnapshot().warp?.buffering).toBe(false);
    expect(seeks(calls)).toEqual([]);
    expect(runs).toHaveLength(0);
    expect(releases).toEqual([]);
  });

  it('waits at normal speed until the target region is buffered, then runs and arrives by playback', async () => {
    const { engine, media, calls } = setup();
    media.bufferedEnd = 55; // 5 s ahead: the 10 s span isn't ready
    engine.warp();
    expect(media.playbackRate).toBe(1);
    media.bufferedEnd = 100;
    media.fire('progress');
    expect(media.playbackRate).toBe(10);
    media.currentTime = 59.95;
    media.fire('timeupdate');
    expect(engine.getSnapshot().mode).toBe('idle');
    expect(media.playbackRate).toBe(1);
    expect(seeks(calls)).toEqual([]); // arrived by playback, nothing re-buffered
  });
});

describe('Reverse Warp → normal playback handoff', () => {
  it('keeps the last reverse frame and the video paused until the seek has settled', () => {
    const { engine, media, calls, runs, releases, frame } = setup();
    engine.warpBack({ hudHidden: true });
    media.seeking = true; // the landing seek is still in flight
    runs[0].shown = 40;
    runs[0].arrive();
    expect(calls).not.toContain('play');
    expect(releases).toEqual([]);
    expect(engine.getSnapshot()).toMatchObject({ mode: 'idle', hudHold: true, reverseHold: true });
    media.seeking = false;
    media.fire('seeked');
    expect(calls.at(-1)).toBe('play');
    expect(releases).toEqual(['playing']);
    expect(engine.getSnapshot()).toMatchObject({ hudHold: true, reverseHold: true });
    frame();
    expect(engine.getSnapshot()).toMatchObject({ hudHold: false, reverseHold: false });
  });

  it('waits for media ahead of the landing point, not only the landing frame', async () => {
    const { engine, media, calls, runs, releases } = setup();
    engine.warpBack();
    media.bufferedEnd = 42; // 2 s past the landing point: not enough to play on
    runs[0].shown = 40;
    runs[0].arrive();
    expect(calls).not.toContain('play');
    // A genuine wait shows the deck loader after 280 ms, never before.
    expect(engine.getSnapshot().landingBuffering).toBe(false);
    await new Promise((r) => setTimeout(r, 400));
    expect(engine.getSnapshot().landingBuffering).toBe(true);
    expect(releases).toEqual([]);
    media.bufferedEnd = 100;
    media.fire('progress');
    expect(calls.at(-1)).toBe('play');
    expect(releases).toEqual(['playing']);
    expect(engine.getSnapshot().landingBuffering).toBe(false);
  });

  it('waits for the element to have data for the next frames', () => {
    const { engine, media, calls, runs } = setup();
    engine.warpBack();
    media.readyState = 2; // HAVE_CURRENT_DATA: the landed frame only
    runs[0].arrive();
    expect(calls).not.toContain('play');
    media.readyState = 4;
    media.fire('progress');
    expect(calls.at(-1)).toBe('play');
  });

  it('hands over after the landing timeout rather than waiting forever', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
    try {
      const { engine, media, calls, runs, releases } = setup();
      engine.warpBack();
      media.bufferedEnd = 41;
      runs[0].arrive();
      vi.advanceTimersByTime(7900);
      expect(calls).not.toContain('play');
      vi.advanceTimersByTime(300);
      expect(calls.at(-1)).toBe('play');
      expect(releases).toEqual(['playing']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a paused start lands paused: the picture goes back once the landed frame shows', () => {
    const { engine, store, media, calls, runs, releases } = setup();
    store.pause();
    engine.warpBack();
    media.seeking = true;
    runs[0].arrive();
    expect(releases).toEqual([]);
    media.seeking = false;
    media.fire('seeked');
    expect(releases).toEqual(['landed']);
    expect(calls).not.toContain('play');
    expect(engine.getSnapshot().mode).toBe('frozen');
  });

  it('play pressed during the wait goes at once; a seek wins; → warps forward from the landing point', () => {
    const a = setup();
    a.engine.warpBack();
    a.media.bufferedEnd = 41;
    a.runs[0].arrive();
    a.store.play();
    expect(a.releases).toEqual(['playing']);
    expect(a.calls.filter((c) => c === 'play')).toHaveLength(1);

    const b = setup();
    b.engine.warpBack();
    b.media.bufferedEnd = 41;
    b.runs[0].arrive();
    b.store.seek(70);
    expect(b.releases).toEqual(['landed']);
    expect(b.calls.at(-1)).toBe('play');

    const c = setup();
    c.engine.warpBack();
    c.media.bufferedEnd = 41;
    c.runs[0].arrive();
    c.engine.warp();
    expect(c.releases).toEqual(['playing']);
    expect(c.engine.getSnapshot().warp).toMatchObject({ direction: 'forward', from: 40, to: 50 });
  });

  it('a second reverse press during the wait reverses again, keeping the playing state to restore', () => {
    const { engine, media, runs } = setup();
    engine.warpBack();
    media.bufferedEnd = 41;
    runs[0].arrive();
    engine.warpBack();
    expect(runs).toHaveLength(2);
    expect([runs[1].from, runs[1].to]).toEqual([40, 30]);
    expect(engine.getSnapshot()).toMatchObject({ mode: 'warp-reverse', reverseHold: true });
  });

  it('measures completion → first uninterrupted playing frame', () => {
    const { engine, media, runs } = setup();
    const samples: unknown[] = [];
    engine.onHandoff((s) => samples.push(s));
    engine.warpBack();
    runs[0].shown = 40;
    runs[0].arrive();
    const start = performance.now();
    for (let i = 0; i < 15; i++) media.present(start + 5 + i * (1000 / 30));
    expect(engine.handoffs).toHaveLength(1);
    expect(engine.handoffs[0]).toMatchObject({ direction: 'reverse', outcome: 'ok', interruptions: 0 });
    expect(engine.handoffs[0].ms).toBeGreaterThanOrEqual(0);
    expect(samples).toHaveLength(1);
  });
});

describe('Forward Warp → normal playback handoff', () => {
  it('runs only once 4 s past the target are buffered too, so 1× goes on from the landing', () => {
    const { engine, media } = setup();
    media.bufferedEnd = 62; // the span (→ 60) but not what follows it
    engine.warp();
    expect(engine.getSnapshot().mode).toBe('warp-forward');
    expect(media.playbackRate).toBe(1);
    media.bufferedEnd = 64.5;
    media.fire('progress');
    expect(media.playbackRate).toBe(10);
  });

  it('drops to normal speed mid-run if the media past the target runs short', () => {
    const { engine, media } = setup();
    engine.warp();
    expect(media.playbackRate).toBe(10);
    media.bufferedEnd = 58;
    media.currentTime = 56;
    media.fire('timeupdate');
    expect(media.playbackRate).toBe(1);
    expect(engine.getSnapshot().mode).toBe('warp-forward');
  });

  it('measures arrival → first uninterrupted playing frame', () => {
    const { engine, media } = setup();
    engine.warp();
    media.currentTime = 59.95;
    media.fire('timeupdate');
    expect(media.playbackRate).toBe(1);
    const start = performance.now();
    for (let i = 0; i < 15; i++) media.present(start + i * (1000 / 30));
    expect(engine.handoffs.at(-1)).toMatchObject({ direction: 'forward', outcome: 'ok' });
  });
});

describe('Forward Warp quality pin', () => {
  function withLock(engine: TemporalEngine) {
    const log: string[] = [];
    engine.setQualityLock({
      pin: () => {
        log.push('pin');
        return () => log.push('unpin');
      },
    });
    return log;
  }

  it('pins the playing rendition for the warp and goes back to Auto once playback has settled', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
    try {
      const { engine, media } = setup();
      const log = withLock(engine);
      engine.warp();
      expect(log).toEqual(['pin']);
      expect(engine.getSnapshot().qualityPinned).toBe(true);
      media.currentTime = 59.95;
      media.fire('timeupdate'); // arrives
      expect(log).toEqual(['pin']);
      vi.advanceTimersByTime(3100);
      expect(log).toEqual(['pin', 'unpin']);
      expect(engine.getSnapshot().qualityPinned).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps one pin across warps in quick succession', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
    try {
      const { engine, media } = setup();
      const log = withLock(engine);
      engine.warp();
      media.currentTime = 59.95;
      media.fire('timeupdate');
      vi.advanceTimersByTime(1000);
      engine.warp();
      media.currentTime = 69.95;
      media.fire('timeupdate');
      vi.advanceTimersByTime(3100);
      expect(log).toEqual(['pin', 'unpin']);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a quality the viewer picks meanwhile is kept: the pin is forgotten, Auto doesn't come back", () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
    try {
      const { engine } = setup();
      const log = withLock(engine);
      engine.warp();
      engine.forgetQualityPin();
      engine.cancelWarp('user-pause');
      vi.advanceTimersByTime(5000);
      expect(log).toEqual(['pin']);
      expect(engine.getSnapshot().qualityPinned).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing without a lock, or when a quality is already chosen (pin() returns null)', () => {
    const { engine } = setup();
    engine.setQualityLock({ pin: () => null });
    engine.warp();
    expect(engine.getSnapshot().qualityPinned).toBe(false);
  });
});

describe('decoder underflow guard', () => {
  const fake = () => vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'performance'] });
  /** These cases test readiness alone: no frame callbacks (the frozen-picture signal is tested below). */
  const noFrames = (m: FakeMedia) => Object.assign(m, { requestVideoFrameCallback: undefined });

  it('after a forward warp: a decoder starved with media buffered gets ONE flush at the same position', () => {
    fake();
    try {
      const { engine, media, calls } = setup();
      noFrames(media);
      engine.warp();
      media.currentTime = 59.95;
      media.fire('timeupdate'); // arrives, playing at 1×
      vi.advanceTimersByTime(1500);
      media.readyState = 2; // starved, while [0, 100] is buffered
      vi.advanceTimersByTime(300);
      expect(seeks(calls)).toEqual([]); // not yet: short dips recover on their own
      vi.advanceTimersByTime(300);
      expect(seeks(calls)).toEqual(['seek:59.95']);
      expect(engine.recoveries).toBe(1);
      vi.advanceTimersByTime(3000); // still starved: no loop
      expect(seeks(calls)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves normal loading alone: no flush when the media ahead is not buffered, or when paused', () => {
    fake();
    try {
      const a = setup();
      noFrames(a.media);
      a.engine.warp();
      a.media.currentTime = 59.95;
      a.media.fire('timeupdate');
      a.media.readyState = 2;
      a.media.bufferedEnd = 61; // only 1 s ahead: genuine loading
      vi.advanceTimersByTime(3000);
      expect(seeks(a.calls)).toEqual([]);

      const b = setup();
      noFrames(b.media);
      b.engine.warp();
      b.media.currentTime = 59.95;
      b.media.fire('timeupdate');
      b.store.pause();
      b.media.readyState = 2;
      vi.advanceTimersByTime(3000);
      expect(seeks(b.calls)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops watching after its window', () => {
    fake();
    try {
      const { engine, media, calls } = setup();
      noFrames(media);
      engine.warp();
      media.currentTime = 59.95;
      media.fire('timeupdate');
      vi.advanceTimersByTime(8500);
      media.readyState = 2;
      vi.advanceTimersByTime(2000);
      expect(seeks(calls)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('during the 10× run a decoder starved for over 1 s ends the warp with its fallback seek, not after 2.5 s', () => {
    fake();
    try {
      const { engine, media, calls } = setup();
      noFrames(media);
      engine.warp();
      expect(media.playbackRate).toBe(10);
      media.currentTime = 52;
      media.readyState = 2;
      vi.advanceTimersByTime(800);
      expect(seeks(calls)).toEqual([]); // a dip that may still recover on its own
      vi.advanceTimersByTime(400);
      expect(seeks(calls)).toEqual(['seek:60']);
      expect(engine.getSnapshot().mode).toBe('idle');
      expect(engine.recoveries).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a frozen picture while the clock runs on (readyState still fine) gets the same single flush', () => {
    fake();
    try {
      const { engine, media, calls } = setup();
      engine.warp();
      media.currentTime = 59.95;
      media.fire('timeupdate'); // arrives
      // 1× playback presenting frames normally: no flush
      for (let i = 0; i < 30; i++) {
        vi.advanceTimersByTime(40);
        media.present(performance.now());
      }
      expect(seeks(calls)).toEqual([]);
      // frames stop while the clock (audio) runs on, readyState stays 4
      for (let i = 0; i < 6; i++) {
        vi.advanceTimersByTime(100);
        media.currentTime += 0.1;
      }
      expect(seeks(calls)).toHaveLength(1);
      expect(engine.recoveries).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a paused video, or one whose clock stopped, is not a frozen picture', () => {
    fake();
    try {
      const { engine, media, calls, store } = setup();
      engine.warp();
      media.currentTime = 59.95;
      media.fire('timeupdate');
      media.present(performance.now());
      vi.advanceTimersByTime(2000); // no frames, but the clock didn't move either
      store.pause();
      vi.advanceTimersByTime(2000);
      expect(seeks(calls)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

