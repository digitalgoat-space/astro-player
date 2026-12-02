/**
 * TemporalEngine — the state machine behind ASTRO's signature interactions:
 * TIME WARP (+10 s traversed at 10×, in about one second), REVERSE WARP (−10 s traversed backwards
 * at 10×), SKIP BACK (a standard −10 s seek, Reverse Warp's fallback) and FREEZE FIELD.
 *
 * Video.js stays the source of truth for playback: every *write* goes through
 * the Video.js player store actions (play / pause / seek / setPlaybackRate) so
 * its state, UI components and announcer stay in sync. The engine only *reads*
 * the attached HTMLVideoElement (currentTime, paused, playbackRate, buffered…) and
 * listens to its events to detect user interruptions.
 *
 * Modes are mutually exclusive: idle | warp-forward | warp-reverse | frozen. Skip back is a plain seek,
 * not a mode.
 *
 * REVERSE WARP can't use the element (negative playbackRate is unsupported or unreliable). It plays
 * the frame history backwards instead — copies of the frames the player has already shown, kept by
 * the reverse backend (reverse/browser.ts) — on the reverse surface, a canvas over the picture, so
 * a press draws its first frame at once and needs no download or decoder. Meanwhile the video holds
 * paused (internally: no freeze, no audio) and makes ONE seek, at the start, to the frame the run
 * will end on: the seek is hidden under the canvas and done by the time it hands the picture back.
 * Video.js shows the HUD whenever the media is paused, so while the engine holds a playing video
 * paused, `reverseHold` lets the skin keep the play glyph and (`hudHold`) a hidden HUD as they were.
 * Without a frame history (no OffscreenCanvas) or when frames don't come in time, it is the plain
 * skip back.
 *
 * TIME WARP plays the media at 10×. It first checks that the whole span is buffered — reusing what
 * is already downloaded, otherwise waiting for it — and only then switches to 10×; if the buffer
 * runs short mid-run it drops back to normal speed until the target is covered again. A warp that
 * can't start, stops progressing or overruns its deadline falls back to one plain seek to its target.
 * While it runs, an Auto quality is pinned to the rendition playing (QualityLock): adaptive selection
 * during 10× playback made Chrome's hardware decoder starve (DECODER_UNDERFLOW) in most warps.
 *
 * DECODER UNDERFLOW GUARD: Chrome can leave the video decoder starved — the element short of data
 * (readyState < HAVE_FUTURE_DATA) while seconds of media are buffered past the playhead — and not
 * recover on its own. During a warp, and for a while after each handoff, that state held for
 * UNDERFLOW_MS is answered by ONE flush: a seek to the current position (once per handoff).
 *
 * FREEZE FIELD is the visual state of a *deliberate* pause: any pause the user makes
 * (Pause control, Space / K, click-to-pause) freezes, and playing again thaws. Pauses and plays
 * the engine issues itself are flagged as internal and never freeze or cancel; neither do
 * end-of-media or source-change pauses.
 */

import { HANDOFF_DEFAULTS, measureHandoff, type HandoffSample } from './handoff';
import type { ReverseBackend, ReverseRunHandle } from './reverse/browser';

export type TemporalMode = 'idle' | 'warp-forward' | 'warp-reverse' | 'frozen';
export type FpsSource = 'metadata' | 'detected' | 'fallback';
export type PulseKind = 'warp-arrive' | 'warp-cancel' | 'boundary';

export interface WarpInfo {
  direction: 'forward' | 'reverse';
  from: number;
  to: number;
  progress: number;
  stacks: number;
  /**
   * The warp is waiting for its span to download (genuine buffering). A paused start stays paused
   * meanwhile, so Video.js' own buffering state can't report it.
   */
  buffering: boolean;
}

export interface TemporalSnapshot {
  mode: TemporalMode;
  warp: WarpInfo | null;
  frozenAt: number | null;
  /** True briefly after the freeze field is released, for the thaw animation. */
  thawing: boolean;
  fps: number;
  /** Frame rate behind the Freeze Field T-LOCK frame counter. */
  fpsSource: FpsSource;
  pulse: { kind: PulseKind; nonce: number } | null;
  announcement: { text: string; nonce: number } | null;
  /** A Reverse Warp holds a playing video paused: the skin keeps showing it as playing. */
  reverseHold: boolean;
  /** …and the HUD was hidden when it began: the skin keeps it hidden while the viewer is idle. */
  hudHold: boolean;
  /** A finished Reverse Warp is genuinely waiting for playback to be ready (shown after 280 ms). */
  landingBuffering: boolean;
  /** The engine holds Auto quality on one rendition for a Forward Warp: the quality UI still reads Auto. */
  qualityPinned: boolean;
}

/**
 * Pins the rendition playing now, while Auto is chosen (TemporalContext.tsx). Returns the release,
 * which goes back to Auto unless the viewer picked a quality meanwhile; null when there is nothing
 * to pin (a quality is already chosen, or none is known).
 */
export interface QualityLock {
  pin(): (() => void) | null;
}

/** The subset of the Video.js player store the engine drives. */
export interface TemporalStore {
  play(): Promise<void>;
  pause(): void;
  seek(time: number): Promise<number>;
  setPlaybackRate(rate: number): void;
}

export interface TemporalOptions {
  fps?: number;
  fallbackFps: number;
  warpRate: number;
  warpSpan: number;
}

type CancelReason =
  | 'user-pause'
  | 'user-rate'
  | 'external-seek'
  | 'blocked'
  | 'not-ready'
  | 'stalled'
  | 'timeout'
  | 'source-change'
  | 'dispose';

/** Failures: the warp is cancelled and replaced by one plain seek to its target. */
const FALLBACK_REASONS: ReadonlySet<CancelReason> = new Set(['blocked', 'not-ready', 'stalled', 'timeout']);

/** Playback state from before the warp, restored when it ends. */
interface RestoreState {
  origRate: number;
  wasPaused: boolean;
  /** Started from a deliberate pause: re-enter the freeze field if it ends paused. */
  wasFrozen: boolean;
}

interface WarpSession extends RestoreState {
  /** performance.now() since the decoder has been starved with media buffered (null: it isn't). */
  starvedSince: number | null;
  from: number;
  to: number;
  stacks: number;
  /** 'preparing' until the span is buffered (again, after a rebuffer), then 'running' at 10×. */
  phase: 'preparing' | 'running';
  /** performance.now() when the warp began (deadline) and when the current phase began. */
  startedAt: number;
  phaseAt: number;
  /** The last position seen advancing. */
  pos: number;
  /** performance.now() of the last progress, for stall detection. */
  progressAt: number;
  /** Published as WarpInfo.buffering. */
  buffering: boolean;
}

/** An active Reverse Warp. The run reports through callbacks that check it is still this object. */
interface ReverseSession extends RestoreState {
  from: number;
  to: number;
  stacks: number;
  run: ReverseRunHandle;
  progress: number;
  buffering: boolean;
  /** Where the engine's own seek sent the video (the landing frame), so its `seeking` isn't the user's. */
  seekTarget: number;
}

/**
 * A finished Reverse Warp handing back to normal playback: its last frame stays on the surface and
 * the video stays paused (so neither Video.js' loader nor its HUD shows) until playback can go on.
 */
interface Landing extends RestoreState {
  at: number;
  startedAt: number;
  /** When the warp completed, for the handoff measurement. */
  completeAt: number;
  buffering: boolean;
}

type ReverseCancel = 'user-play' | 'external-seek' | 'superseded' | 'stalled' | 'source-change' | 'dispose';

/** The engine's own seek is recognised within this (s): currentTime reads its target while it runs. */
const OWN_SEEK_TOLERANCE = 0.05;

interface VideoFrameMeta {
  mediaTime: number;
  presentedFrames: number;
}
type FrameCallbackVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: VideoFrameMeta) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

const COMMON_FPS = [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60];
const THAW_MS = 700;
/**
 * A warp ends by playback reaching its target, never by a seek in normal use: a seek restarts the
 * decoder from the previous keyframe (and can reload an HLS segment), which showed as a buffering
 * stall right after arrival. ARRIVAL_LEAD ends it this much media time early — about half a frame
 * at 10× — so per-frame checks land centred on the target.
 */
const ARRIVAL_LEAD = 0.08;
/** Only an arrival further than this (s) off the target — a throttled background tab — is corrected by seek. */
const ARRIVAL_TOLERANCE = 0.5;
/** Buffered ranges closer than this (s) count as continuous: segments can leave micro-gaps between them. */
const BUFFER_GAP = 0.25;
/** The end of the media is often buffered slightly short of `duration`. */
const END_SLACK = 0.3;
/** A warp whose span still isn't buffered after this falls back to a plain seek. */
const PREPARE_TIMEOUT_MS = 3000;
/** A running warp with no progress for this long (network down, decoder stuck) falls back to a plain seek. */
const STALL_MS = 2500;
/** Hard limit for a whole warp: this many times its nominal traversal (span / rate), plus DEADLINE_GRACE_MS. */
const DEADLINE_FACTOR = 4;
const DEADLINE_GRACE_MS = 3000;
/** Poll period for buffer readiness, stalls and the deadline. A timer, so it still runs in background tabs. */
const TICK_MS = 100;
/** Running with less than this (s) buffered ahead and the target not covered: back to preparing at normal speed. */
const REBUFFER_AHEAD = 3;
/** A forward jump this small (s) during a warp is the player skipping a buffer gap, not the user seeking. */
const GAP_JUMP = 1.5;
const GAP_TOLERANCE = 0.05;
/** Waiting on missing data only shows as buffering after this long, like the deck loader (280 ms). */
const BUFFERING_DELAY_MS = 280;
/** A skip back whose seek hasn't landed by then no longer anchors the next press. */
const SKIP_ANCHOR_MS = 2000;
/** An engine pause / play whose event hasn't arrived by then is stale: the next one is the user's. */
const INTERNAL_TTL_MS = 1000;
/**
 * Media (s) buffered past a warp's landing point before it hands back to normal playback (one
 * segment), so 1× playback goes on from there without a loading pause while the engine fetches more.
 */
const RESUME_AHEAD = 4;
/** Longest a reverse landing holds its last frame for playback to be ready; then the video takes over. */
const LANDING_TIMEOUT_MS = 8000;
/** A decoder starved this long (ms) with RESUME_AHEAD buffered is stuck, not loading: flush it once. */
const UNDERFLOW_MS = 400;
/**
 * The same starvation can show as a frozen picture while the (audio) clock runs on and readyState
 * stays HAVE_ENOUGH_DATA — measured in Chrome for 2.6 s before it reported `waiting`. No presented
 * frame for this long (ms) during normal playback is that case (normal gaps measured ≤ 250 ms).
 */
const FROZEN_MS = 500;
/**
 * During the 10× run, dips of up to ~0.9 s recover on their own (measured in Chrome); a decoder
 * starved longer doesn't, so the warp ends with its fallback seek then instead of after STALL_MS.
 */
const UNDERFLOW_WARP_MS = 1000;
/** How long after a handoff (ms) the underflow guard watches normal playback. */
const GUARD_WINDOW_MS = 8000;
/** Auto quality comes back this long (ms) after a Forward Warp ends, once 1× playback has settled. */
const UNPIN_DELAY_MS = 3000;
/** Safety release of the reverse hold if the handoff frame never comes (beyond the surface's own 4 s). */
const HOLD_SAFETY_MS = 4500;

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

function spokenTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const m = Math.floor(s / 60);
  const sec = s % 60;
  return m > 0 ? `${m} minute${m === 1 ? '' : 's'} ${sec} second${sec === 1 ? '' : 's'}` : `${sec} second${sec === 1 ? '' : 's'}`;
}

export class TemporalEngine {
  private readonly opts: TemporalOptions;
  private readonly listeners = new Set<() => void>();
  private snap: TemporalSnapshot;

  private store: TemporalStore | null = null;
  private media: FrameCallbackVideo | null = null;
  private teardownMedia: (() => void) | null = null;

  /** The active warp. Every async callback checks it is still this object before acting. */
  private session: WarpSession | null = null;
  private raf = 0;
  private ticker: ReturnType<typeof setInterval> | undefined;
  /**
   * Target of the latest skip back while its seek is in flight: a quick second press steps back
   * from there (−20 s), not from the not-yet-updated currentTime. Each press takes a new token, so
   * a superseded seek settling late can't clear a newer anchor.
   */
  private skipAnchor: number | null = null;
  private skipToken = 0;
  private skipTimer: ReturnType<typeof setTimeout> | undefined;
  /**
   * performance.now() deadlines while a pause / play issued by the engine is waiting for its event
   * (0 = none). Time-bounded, so one that never produces an event can't swallow the user's next.
   */
  private internalPauseUntil = 0;
  private internalPlayUntil = 0;
  private reverse: ReverseSession | null = null;
  private reverseBackend: ReverseBackend | null = null;
  /** Drops the reverse hold if a run's restoring `play` never produces an event. */
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private landing: Landing | null = null;
  private qualityLock: QualityLock | null = null;
  private unpin: (() => void) | null = null;
  private unpinTimer: ReturnType<typeof setTimeout> | undefined;
  /** The reverse hold is released on the handoff frame (the surface's callback), not on `play`. */
  private handoffPending = false;
  private guardTimer: ReturnType<typeof setInterval> | undefined;
  private guardUntil = 0;
  private starvedSince: number | null = null;
  private guardUsed = false;
  /** Presented frames (requestVideoFrameCallback), watched while a warp runs or the guard is on. */
  private frameWatch: { handle: number; lastAt: number; lastTime: number } | null = null;
  /** Underflow recoveries performed (diagnostics, tests). */
  recoveries = 0;
  private landingTimer: ReturnType<typeof setInterval> | undefined;
  private stopMeter: (() => void) | null = null;
  private readonly handoffListeners = new Set<(sample: HandoffSample) => void>();
  /** The last warp → playback handoffs measured (newest last). */
  readonly handoffs: HandoffSample[] = [];
  private readonly reverseFrameListeners = new Set<(surface: HTMLCanvasElement) => void>();
  private thawTimer: ReturnType<typeof setTimeout> | undefined;
  private announceTimer: ReturnType<typeof setTimeout> | undefined;
  private nonce = 0;

  constructor(opts: TemporalOptions) {
    this.opts = opts;
    this.snap = {
      mode: 'idle',
      warp: null,
      frozenAt: null,
      thawing: false,
      fps: opts.fps ?? opts.fallbackFps,
      fpsSource: opts.fps ? 'metadata' : 'fallback',
      pulse: null,
      announcement: null,
      reverseHold: false,
      hudHold: false,
      landingBuffering: false,
      qualityPinned: false,
    };
  }

  // ---------------------------------------------------------------- store API
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): TemporalSnapshot => this.snap;

  private set(patch: Partial<TemporalSnapshot>): void {
    this.snap = { ...this.snap, ...patch };
    for (const l of this.listeners) l();
  }

  private pulse(kind: PulseKind): void {
    this.set({ pulse: { kind, nonce: ++this.nonce } });
  }

  private announce(text: string, debounceMs = 0): void {
    clearTimeout(this.announceTimer);
    const emit = () => this.set({ announcement: { text, nonce: ++this.nonce } });
    if (debounceMs > 0) this.announceTimer = setTimeout(emit, debounceMs);
    else emit();
  }

  // --------------------------------------------------------------- lifecycle
  attach(store: TemporalStore, media: HTMLVideoElement): void {
    this.store = store;
    if (this.media === media) return;
    this.detachMedia();
    this.media = media as FrameCallbackVideo;

    const on = <K extends keyof HTMLMediaElementEventMap>(type: K, fn: () => void) => {
      media.addEventListener(type, fn);
      return () => media.removeEventListener(type, fn);
    };
    const offs = [
      on('play', this.onPlay),
      on('pause', this.onPause),
      on('seeking', this.onSeeking),
      on('seeked', this.onSeeked),
      on('progress', this.onProgress),
      on('timeupdate', this.onTimeUpdate),
      on('ended', this.onEnded),
      on('ratechange', this.onRateChange),
      on('emptied', this.onEmptied),
    ];
    // A hidden page has no animation frames to present a reverse run on: land on its target.
    const onVisibility = () => {
      if (!document.hidden) return;
      if (this.reverse) this.finishReverse();
      if (this.landing) this.completeLanding();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const stopDetect = this.opts.fps ? undefined : this.detectFrameRate();
    this.teardownMedia = () => {
      offs.forEach((off) => off());
      document.removeEventListener('visibilitychange', onVisibility);
      stopDetect?.();
    };
  }

  private detachMedia(): void {
    this.teardownMedia?.();
    this.teardownMedia = null;
    this.media = null;
  }

  /** Restores playback state and releases every listener and timer. */
  dispose(): void {
    if (this.session) this.cancelWarp('dispose');
    this.cancelReverse('dispose');
    this.endLanding();
    this.stopMeter?.();
    this.stopGuard();
    this.stopSession();
    this.unwatchFrames();
    this.restoreQuality(true);
    clearTimeout(this.skipTimer);
    clearTimeout(this.thawTimer);
    clearTimeout(this.announceTimer);
    clearTimeout(this.holdTimer);
    this.detachMedia();
    this.store = null;
    // Subscribers unsubscribe themselves; keeping the set lets React StrictMode re-mount cleanly.
  }

  // ------------------------------------------------------------- media events
  private onPlay = (): void => {
    // Playing again settles any engine pause still in flight.
    this.internalPauseUntil = 0;
    const ours = this.internalPlayUntil > 0 && performance.now() <= this.internalPlayUntil;
    this.internalPlayUntil = 0;
    // Playing again shows the true play / HUD state — except while a handoff is pending: Video.js hides
    // its HUD in a later listener of this same event, so the hold stays until the handoff frame.
    if (!this.handoffPending) this.releaseHold();
    // Play while a reverse landing waits: go now; the reverse picture stays until a playing frame.
    if (!ours && this.landing) {
      const l = this.endLanding()!;
      this.releaseOnPlayingFrame();
      this.measure('reverse', l.completeAt);
      this.watchHandoff();
      return;
    }
    // Play during a reverse run (Space / K, the play control): stop on the frame shown, play from there.
    if (!ours && this.reverse) {
      this.cancelReverse('user-play');
      return;
    }
    const s = this.session;
    if (!ours && s?.phase === 'preparing') {
      // Played while the warp waits for data: it ends playing, not back in a pause.
      s.wasPaused = false;
      s.wasFrozen = false;
    }
    if (this.snap.mode === 'frozen') this.thaw();
  };

  private onPause = (): void => {
    const m = this.media;
    if (this.internalPauseUntil) {
      const ours = performance.now() <= this.internalPauseUntil;
      this.internalPauseUntil = 0;
      if (ours) return;
    }
    if (!m) return;
    // A reverse run (and its landing) holds the video paused itself; a stray late pause must not freeze.
    if (this.reverse || this.landing) return;
    // A warp never pauses on its own, so a pause here came from the user.
    if (this.session) this.cancelWarp('user-pause');
    // Reaching the end, or losing the source, is not a deliberate hold.
    if (m.ended || m.readyState === HTMLMediaElement.HAVE_NOTHING) return;
    this.enterFreeze();
  };

  /** Pause on the engine's behalf: the resulting `pause` event must not freeze. */
  private pauseInternally(): void {
    if (!this.media || !this.store || this.media.paused) return;
    this.internalPauseUntil = performance.now() + INTERNAL_TTL_MS;
    this.store.pause();
  }

  /** Play on the engine's behalf: the resulting `play` event is not the user's. */
  private playInternally(): Promise<void> {
    if (!this.media || !this.store || !this.media.paused) return Promise.resolve();
    this.internalPlayUntil = performance.now() + INTERNAL_TTL_MS;
    return this.store.play();
  }

  private onSeeking = (): void => {
    const l = this.landing;
    if (l) {
      if (this.media && Math.abs(this.media.currentTime - l.at) <= OWN_SEEK_TOLERANCE) return;
      // The user seeks while the landing waits: theirs wins.
      this.endLanding();
      this.reverseBackend?.release('landed');
      this.restorePlayState(l);
      this.settleHold(l);
      return;
    }
    // A seek right after a handoff isn't part of it.
    if (!this.session && !this.reverse) this.stopMeter?.();
    // During a reverse run only the engine's own landing seek is expected; any other is the user's, and wins.
    const r = this.reverse;
    if (r) {
      if (this.media && Math.abs(this.media.currentTime - r.seekTarget) <= OWN_SEEK_TOLERANCE) return;
      this.cancelReverse('external-seek');
      return;
    }
    const m = this.media;
    const s = this.session;
    if (!m || !s) return;
    const t = m.currentTime;
    // The player nudges playback over small buffer gaps: that's not the user, keep warping.
    if (t >= s.pos - GAP_TOLERANCE && t - s.pos <= GAP_JUMP) return;
    this.cancelWarp('external-seek');
  };

  private onSeeked = (): void => {
    this.checkLanding();
    const s = this.session;
    if (s?.phase === 'preparing') this.checkPrepared(s);
    if (this.snap.mode !== 'frozen' || !this.media) return;
    // A paused seek onto the end sets `ended` without an `ended` event: hand over to replay.
    if (this.media.ended) this.thaw();
    else this.set({ frozenAt: this.media.currentTime });
  };

  private onProgress = (): void => {
    this.checkLanding();
    const s = this.session;
    if (s?.phase === 'preparing') this.checkPrepared(s);
  };

  private onTimeUpdate = (): void => {
    const s = this.session;
    if (!s) return;
    // Backup for background tabs, where requestAnimationFrame is throttled.
    if (s.phase === 'running') this.checkForward();
    else this.checkPrepared(s);
  };

  private onEnded = (): void => {
    if (this.session) this.finishWarp();
    // Seeking onto the last frame while frozen: hand over to the ended / replay state.
    else if (this.snap.mode === 'frozen') this.thaw();
  };

  private onRateChange = (): void => {
    const m = this.media;
    // Reverse runs don't use the element's rate: a speed picked meanwhile is the one to come back to.
    if (m && this.reverse) {
      this.reverse.origRate = m.playbackRate;
      return;
    }
    const s = this.session;
    // Reads the live rate, so the engine's own warp-rate change never counts as the user's.
    if (!m || !s || m.playbackRate === this.opts.warpRate) return;
    // The user picked a speed: keep it for when the warp ends.
    s.origRate = m.playbackRate;
    // Mid-run it also ends the warp. Preparing doesn't use the rate.
    if (s.phase === 'running') this.cancelWarp('user-rate');
  };

  private onEmptied = (): void => {
    this.internalPauseUntil = 0;
    this.internalPlayUntil = 0;
    this.skipAnchor = null;
    if (this.session) this.cancelWarp('source-change');
    this.cancelReverse('source-change');
    if (this.endLanding()) this.reverseBackend?.release('now');
    this.handoffPending = false;
    this.releaseHold();
    this.stopMeter?.();
    this.stopGuard();
    this.unwatchFrames();
    this.restoreQuality(true);
    if (this.snap.mode === 'frozen') this.set({ mode: 'idle', frozenAt: null });
  };

  // --------------------------------------------------------------- TIME WARP
  /** Traverse `warpSpan` seconds forward at `warpRate`×. Repeated activation stacks. */
  warp(): void {
    const m = this.media;
    if (!m || !this.store || !this.hasDuration()) return;
    // Forward during a reverse run: land on the frame shown, then warp forward from there.
    const r = this.reverse;
    if (r) {
      const at = this.endReverse(r);
      this.releaseOnPlayingFrame(); // the reverse picture stays until the forward warp plays
      this.startWarp({ origRate: r.origRate, wasPaused: r.wasPaused, wasFrozen: r.wasFrozen }, at);
      return;
    }
    // Forward while a reverse landing waits: warp from the landing point instead.
    const l = this.endLanding();
    if (l) {
      this.releaseOnPlayingFrame();
      this.startWarp({ origRate: l.origRate, wasPaused: l.wasPaused, wasFrozen: l.wasFrozen }, l.at);
      return;
    }
    const s = this.session;
    if (s) {
      s.to = Math.min(s.to + this.opts.warpSpan, this.endTime());
      s.stacks += 1;
      this.publishWarp();
      this.announce(`Time warp extended to ${spokenTime(s.to)}`);
      return;
    }
    if (this.endTime() - m.currentTime < 0.25) {
      this.pulse('boundary');
      this.announce('Already at the end of the timeline');
      return;
    }
    const wasFrozen = this.snap.mode === 'frozen';
    if (wasFrozen) this.thaw();
    this.startWarp({ origRate: m.playbackRate, wasPaused: m.paused, wasFrozen });
  }

  // --------------------------------------------------------------- SKIP BACK
  /**
   * Standard skip back: one seek to `warpSpan` seconds earlier (never before the start). Playing
   * keeps playing, a deliberate pause stays paused in its Freeze Field (the seek moves its
   * T-LOCK); no pause is issued, so nothing here can start a Freeze Field. A warp in flight ends
   * first with its speed and play / pause state restored.
   */
  skipBack(): void {
    const m = this.media;
    const store = this.store;
    if (!m || !store || !this.hasDuration()) return;

    if (this.reverse) this.cancelReverse('superseded');
    const s = this.session;
    if (s) {
      this.stopSession(); // mode idle first, so the seek below isn't read as an external one
      this.set({ mode: 'idle', warp: null });
      if (m.playbackRate !== s.origRate) store.setPlaybackRate(s.origRate);
      this.restorePlayState(s);
    }

    const from = this.skipAnchor ?? m.currentTime;
    if (from < 0.25) {
      this.pulse('boundary');
      this.announce('Already at the start of the timeline');
      return;
    }
    const target = Math.max(0, from - this.opts.warpSpan);
    const token = ++this.skipToken;
    const settle = () => {
      if (this.skipToken !== token) return;
      this.skipAnchor = null;
      clearTimeout(this.skipTimer);
    };
    this.skipAnchor = target;
    clearTimeout(this.skipTimer);
    this.skipTimer = setTimeout(settle, SKIP_ANCHOR_MS);
    // Video.js supersedes an earlier seek still in flight: only the latest target is applied.
    void store.seek(target).then(settle, settle);
    this.announce(`Skipped back to ${spokenTime(target)}`);
  }

  private hasDuration(): boolean {
    const d = this.media?.duration ?? 0;
    return Number.isFinite(d) && d > 0;
  }

  private endTime(): number {
    const d = this.media?.duration ?? 0;
    return Number.isFinite(d) ? Math.max(0, d - 0.05) : 0;
  }

  private startWarp(restore: RestoreState, at?: number): void {
    const m = this.media!;
    const now = performance.now();
    // During a seek in flight currentTime already reads its target: the position we continue from.
    const pos = at ?? m.currentTime;
    this.stopMeter?.();
    this.stopGuard();
    this.pinQuality();
    const s: WarpSession = {
      starvedSince: null,
      ...restore,
      from: pos,
      to: Math.min(pos + this.opts.warpSpan, this.endTime()),
      stacks: 1,
      phase: 'preparing',
      startedAt: now,
      phaseAt: now,
      pos,
      progressAt: now,
      buffering: false,
    };
    this.session = s;
    this.set({ mode: 'warp-forward' });
    this.publishWarp(0);
    this.announce(`Time warp forward, ${this.opts.warpRate} times speed`);
    this.ticker = setInterval(() => this.tick(s), TICK_MS);
    this.checkPrepared(s);
  }

  /** Deadline, readiness polling while preparing, stall detection while running. */
  private tick(s: WarpSession): void {
    const m = this.media;
    if (this.session !== s || !m) return;
    const now = performance.now();
    if (now - s.startedAt > this.deadlineMs(s)) {
      this.cancelWarp('timeout');
      return;
    }
    if (m.currentTime > s.pos + 0.01) {
      s.pos = m.currentTime;
      if (s.phase === 'running') s.progressAt = now;
    }
    if (s.phase === 'preparing') {
      this.checkPrepared(s);
      return;
    }
    // A starved decoder with the span buffered doesn't come back by waiting: end the warp the plain
    // way (its fallback seek to the target flushes the decoder) instead of holding the loader 2.5 s.
    if (this.decoderStarved()) s.starvedSince ??= now;
    else s.starvedSince = null;
    const starved = s.starvedSince !== null && now - s.starvedSince > UNDERFLOW_WARP_MS;
    if (starved || this.pictureFrozen(UNDERFLOW_WARP_MS)) {
      this.recoveries++;
      this.cancelWarp('stalled');
      return;
    }
    if (now - s.progressAt > STALL_MS) this.cancelWarp('stalled');
  }

  /** Nominal traversal (span / rate, stacks included) × DEADLINE_FACTOR + grace: 10 s at 10× → 7 s. */
  private deadlineMs(s: WarpSession): number {
    return ((s.to - s.from) / this.opts.warpRate) * 1000 * DEADLINE_FACTOR + DEADLINE_GRACE_MS;
  }

  /** End of the buffered run containing `from` (micro-gaps bridged), or -1 if `from` isn't buffered. */
  private bufferedReach(from: number): number {
    const ranges = this.media!.buffered;
    let reach = -1;
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges.start(i);
      const end = ranges.end(i);
      if (reach < 0) {
        if (start <= from + BUFFER_GAP && end > from) reach = end;
      } else if (start <= reach + BUFFER_GAP) {
        reach = Math.max(reach, end);
      } else break;
    }
    return reach;
  }

  /** Whether [from, to] is buffered continuously. */
  private isBuffered(from: number, to: number): boolean {
    return this.bufferedReach(from) >= Math.min(to, this.media!.duration - END_SLACK);
  }

  /**
   * Preparing: start the 10× run once the span ahead is buffered and the element can play. Until
   * then a playing video keeps its normal speed and a paused one stays paused.
   */
  private checkPrepared(s: WarpSession): void {
    const m = this.media;
    if (this.session !== s || s.phase !== 'preparing' || !m) return;
    if (m.currentTime >= s.to - ARRIVAL_LEAD) {
      this.finishWarp(); // played into the target while waiting
      return;
    }
    // The span and RESUME_AHEAD past the target: normal playback goes on from the landing at once.
    const buffered = this.isBuffered(m.currentTime, s.to + RESUME_AHEAD);
    if (buffered && !m.seeking && m.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
      this.setBuffering(s, false);
      this.runForward(s);
      return;
    }
    const waited = performance.now() - s.phaseAt;
    if (waited > PREPARE_TIMEOUT_MS) this.cancelWarp('not-ready');
    else if (!buffered && waited > BUFFERING_DELAY_MS) this.setBuffering(s, true);
  }

  private setBuffering(s: WarpSession, on: boolean): void {
    if (this.session !== s || s.buffering === on) return;
    s.buffering = on;
    this.publishWarp();
  }

  private runForward(s: WarpSession): void {
    const m = this.media!;
    const now = performance.now();
    s.phase = 'running';
    s.phaseAt = now;
    s.pos = m.currentTime;
    s.progressAt = now;
    this.store!.setPlaybackRate(this.opts.warpRate);
    this.watchFrames();
    if (m.paused) {
      this.playInternally().catch(() => {
        if (this.session === s) this.cancelWarp('blocked');
      });
    }
    const frame = () => {
      if (this.session !== s) return;
      this.checkForward();
      if (this.session === s) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  private checkForward(): void {
    const m = this.media;
    const s = this.session;
    if (!m || !s || s.phase !== 'running') return;
    const t = m.currentTime;
    // Arrival by playback only: 10× takes a few frames to get going, so 10 s takes about 1.05 s.
    if (t >= s.to - ARRIVAL_LEAD) {
      this.finishWarp();
      return;
    }
    if (t > s.pos) {
      s.pos = t;
      s.progressAt = performance.now();
    }
    // The buffer runs out before the target (a stacked press outran the download): wait at normal
    // speed until it covers the target again, instead of stalling at 10×.
    if (this.bufferedReach(t) - t < REBUFFER_AHEAD && !this.isBuffered(t, s.to + RESUME_AHEAD)) {
      this.rebuffer(s);
      return;
    }
    const progress = Math.min(1, Math.max(0, (t - s.from) / (s.to - s.from || 1)));
    if (Math.abs(progress - (this.snap.warp?.progress ?? 0)) > 0.004) this.publishWarp(progress);
  }

  /** Running → preparing again, still playing at the original speed (onRateChange ignores it there). */
  private rebuffer(s: WarpSession): void {
    s.phase = 'preparing';
    s.phaseAt = performance.now();
    cancelAnimationFrame(this.raf);
    this.store!.setPlaybackRate(s.origRate);
  }

  private publishWarp(progress?: number): void {
    const s = this.session;
    if (!s) return;
    this.set({
      warp: {
        direction: 'forward',
        from: s.from,
        to: s.to,
        stacks: s.stacks,
        progress: progress ?? this.snap.warp?.progress ?? 0,
        buffering: s.buffering,
      },
    });
  }

  private stopSession(): void {
    cancelAnimationFrame(this.raf);
    clearInterval(this.ticker);
    if (this.session) this.restoreQuality(false);
    this.session = null;
    queueMicrotask(() => {
      if (!this.session && !this.guardTimer) this.unwatchFrames();
    });
  }

  /** Back to the play / pause state from before the warp. */
  private restorePlayState(s: RestoreState, at?: number): void {
    const m = this.media!;
    if (s.wasPaused) {
      this.pauseInternally();
      if (s.wasFrozen) this.enterFreeze({ at, silent: true });
    } else if (m.paused && !m.ended) {
      this.playInternally().catch(() => undefined);
    }
  }

  /**
   * Arrive at the target: playback is already there, so only the speed and play state are
   * restored — no seek, unless the arrival is far off (throttled background tab).
   */
  private finishWarp(): void {
    const s = this.session;
    const store = this.store;
    const m = this.media;
    if (!s || !store || !m) return;
    this.stopSession(); // mode becomes idle first, so the landing seek isn't read as external
    this.set({ mode: 'idle', warp: null });
    if (m.playbackRate !== s.origRate) store.setPlaybackRate(s.origRate);
    let at = m.currentTime;
    if (Math.abs(at - s.to) > ARRIVAL_TOLERANCE) {
      at = s.to;
      void store.seek(s.to).catch(() => undefined);
    }
    this.restorePlayState(s, at);
    // Arrived by playback with RESUME_AHEAD buffered past the target: 1× continues from here.
    if (!s.wasPaused) {
      this.measure('forward', performance.now());
      this.watchHandoff();
    }
    this.pulse('warp-arrive');
    this.announce(`Time warp complete at ${spokenTime(s.to)}`);
  }

  /**
   * Abort the active warp and restore the playback speed and play state. A failure (FALLBACK_REASONS)
   * then does what the press asked for the plain way: one seek to the warp's target. User
   * interruptions stop where they are.
   */
  cancelWarp(reason: CancelReason): void {
    const s = this.session;
    const store = this.store;
    const m = this.media;
    if (!s) return;
    // The session is gone before anything else runs, so no tick or frame callback of this warp
    // can act again — at most one fallback per warp.
    this.stopSession();
    this.set({ mode: 'idle', warp: null });
    const fallback = FALLBACK_REASONS.has(reason);
    if (store && m) {
      if (reason !== 'user-rate' && m.playbackRate !== s.origRate) store.setPlaybackRate(s.origRate);
      if (fallback) {
        void store.seek(s.to).catch(() => undefined);
        this.restorePlayState(s, s.to);
        if (!s.wasPaused) this.watchHandoff();
      } else {
        // The user's own pause / speed wins ('user-pause' freezes through onPause); a lost source
        // or teardown restores nothing else.
        const keep = reason === 'user-pause' || reason === 'user-rate';
        if (!keep && reason !== 'source-change' && reason !== 'dispose') this.restorePlayState(s);
      }
    }
    if (reason === 'dispose') return;
    this.pulse('warp-cancel');
    this.announce(fallback ? `Time warp unavailable, skipped forward to ${spokenTime(s.to)}` : 'Time warp cancelled');
  }

  // ------------------------------------------------------------ REVERSE WARP
  /** The reverse surface registers itself (ReverseSurface.tsx); a change cancels a run in flight. */
  setReverseBackend(backend: ReverseBackend | null): void {
    if (this.reverseBackend === backend) return;
    this.cancelReverse('source-change');
    if (this.endLanding()) this.releaseHold();
    this.handoffPending = false;
    this.reverseBackend = backend;
  }

  /** Called on every reverse frame drawn (the ambient glow samples the surface then). */
  onReverseFrame = (listener: (surface: HTMLCanvasElement) => void): (() => void) => {
    this.reverseFrameListeners.add(listener);
    return () => this.reverseFrameListeners.delete(listener);
  };

  emitReverseFrame(surface: HTMLCanvasElement): void {
    for (const l of this.reverseFrameListeners) l(surface);
  }

  /** The reverse clock's media position while a run is active (the playhead follows it), else null. */
  reversePosition(): number | null {
    return this.reverse ? this.reverse.run.position() : null;
  }

  /**
   * REVERSE WARP: traverse `warpSpan` seconds backwards at `warpRate`×, from the frame history.
   * Repeated presses stack. `hudHidden`: the press came while the HUD was hidden (the seek readout's
   * keys and double-tap), so the skin keeps it hidden through the run. Without a frame history it is
   * the plain skip back.
   */
  warpBack({ hudHidden = false }: { hudHidden?: boolean } = {}): void {
    const m = this.media;
    const store = this.store;
    if (!m || !store || !this.hasDuration()) return;
    const r = this.reverse;
    if (r) {
      if (r.to <= 0) {
        this.pulse('boundary');
        this.announce('Already at the start of the timeline');
        return;
      }
      r.to = Math.max(0, r.to - this.opts.warpSpan);
      r.stacks += 1;
      r.run.extend(r.to);
      this.seekReverse(r, r.run.landingTime()); // one seek per press
      this.publishReverse();
      this.announce(`Reverse time warp extended to ${spokenTime(r.to)}`);
      return;
    }
    const backend = this.reverseBackend;
    if (!backend || !backend.available()) {
      this.skipBack();
      return;
    }

    // A forward warp in flight, or a reverse landing, hands over the state it would have restored.
    let restore: RestoreState;
    const s = this.session;
    const l = this.endLanding();
    if (l) {
      restore = { origRate: l.origRate, wasPaused: l.wasPaused, wasFrozen: l.wasFrozen };
    } else if (s) {
      this.stopSession();
      this.set({ mode: 'idle', warp: null });
      if (m.playbackRate !== s.origRate) store.setPlaybackRate(s.origRate);
      restore = { origRate: s.origRate, wasPaused: s.wasPaused, wasFrozen: s.wasFrozen };
    } else {
      restore = { origRate: m.playbackRate, wasPaused: m.paused, wasFrozen: this.snap.mode === 'frozen' };
    }
    const from = m.currentTime;
    if (from < 0.25) {
      if (s || l) this.restorePlayState(restore);
      if (l) this.reverseBackend?.release('landed');
      this.pulse('boundary');
      this.announce('Already at the start of the timeline');
      return;
    }
    const to = Math.max(0, from - this.opts.warpSpan);

    let session: ReverseSession | null = null;
    const mine = () => session !== null && this.reverse === session;
    const run = backend.start(from, to, {
      onProgress: (pos) => {
        if (!mine()) return;
        const r = session!;
        const progress = Math.min(1, Math.max(0, (r.from - pos) / (r.from - r.to || 1)));
        if (Math.abs(progress - r.progress) < 0.004 && progress < 1) return;
        r.progress = progress;
        this.publishReverse();
      },
      onBuffering: (on) => {
        if (!mine() || session!.buffering === on) return;
        session!.buffering = on;
        this.publishReverse();
      },
      onArrive: () => {
        if (mine()) this.finishReverse();
      },
      onStall: () => {
        if (mine()) this.cancelReverse('stalled');
      },
    });
    if (!run) {
      // Nothing to show and nothing to fill it with.
      if (s || l) this.restorePlayState(restore);
      if (l) this.reverseBackend?.release('landed');
      this.skipBack();
      return;
    }
    this.stopMeter?.();
    this.stopGuard();
    this.handoffPending = false;

    if (this.snap.mode === 'frozen') this.thaw();
    // The video holds still (and silent) under the reverse picture. Pausing makes Video.js show the
    // HUD and the play glyph flip, so the skin is told to keep both as they were (reverseHold / hudHold).
    const hold = !restore.wasPaused;
    this.pauseInternally();
    session = { ...restore, from, to, stacks: 1, run, progress: 0, buffering: false, seekTarget: NaN };
    this.reverse = session;
    clearTimeout(this.holdTimer);
    this.set({ mode: 'warp-reverse', reverseHold: hold, hudHold: hold && hudHidden });
    this.publishReverse();
    this.seekReverse(session, run.landingTime());
    this.announce(`Time warp reverse, ${this.opts.warpRate} times speed`);
  }

  /** The run's seek: the video goes to the landing frame now, hidden under the reverse picture. */
  private seekReverse(r: ReverseSession, at: number): void {
    if (Math.abs(at - r.seekTarget) <= OWN_SEEK_TOLERANCE) return;
    r.seekTarget = at;
    void this.store?.seek(at).catch(() => undefined);
  }

  private publishReverse(): void {
    const r = this.reverse;
    if (!r) return;
    this.set({
      warp: { direction: 'reverse', from: r.from, to: r.to, stacks: r.stacks, progress: r.progress, buffering: r.buffering },
    });
  }

  /** The skin shows the true play / HUD state again. Idempotent. */
  private releaseHold(): void {
    clearTimeout(this.holdTimer);
    if (this.snap.reverseHold || this.snap.hudHold) this.set({ reverseHold: false, hudHold: false });
  }

  /**
   * Stop the run and hand the picture back to the video on `at` (default: the frame on screen).
   * The video is normally there already (the run's seek); otherwise one more seek takes it there.
   * The surface keeps the reverse picture until the video shows the frame. Play state is the
   * caller's to restore. Returns where it landed.
   */
  private endReverse(r: ReverseSession, at = r.run.shownTime()): number {
    const store = this.store;
    this.reverse = null; // first, so a landing seek isn't read as the user's
    r.run.dispose();
    this.set({ mode: 'idle', warp: null });
    if (store && !(Math.abs(at - r.seekTarget) <= OWN_SEEK_TOLERANCE)) void store.seek(at).catch(() => undefined);
    return at;
  }

  /**
   * The reverse picture goes back to the video on its first playing frame, and the hold is released
   * in that same frame callback — by then Video.js has hidden its HUD for the `play` event, so the
   * HUD never shows in between.
   */
  private releaseOnPlayingFrame(): void {
    const backend = this.reverseBackend;
    if (!backend) return;
    this.handoffPending = true;
    backend.release('playing', () => {
      this.handoffPending = false;
      this.releaseHold();
    });
  }

  /** After restoring play state: a run that ends playing drops the hold on its handoff (or `play`), or later. */
  private settleHold(r: RestoreState): void {
    if (r.wasPaused) {
      this.handoffPending = false;
      this.releaseHold();
      return;
    }
    clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => {
      this.handoffPending = false;
      this.releaseHold();
    }, HOLD_SAFETY_MS);
  }

  /** The frame at the target is on screen (or the page was hidden): land there and restore. */
  private finishReverse(): void {
    const r = this.reverse;
    if (!r) return;
    const completeAt = performance.now();
    // A hidden page ends the run wherever it is: land on the target the run's seek already went to.
    const at = this.endReverse(r, document.hidden ? r.seekTarget : r.run.shownTime());
    this.pulse('warp-arrive');
    this.announce(`Reverse time warp complete at ${spokenTime(at)}`);
    this.beginLanding(r, at, completeAt);
  }

  /**
   * Abort the reverse run. A stall lands where the run's seek already went (the plain skip back the
   * press asked for); the user's play / seek win where they are; a lost source restores nothing.
   */
  private cancelReverse(reason: ReverseCancel): void {
    const r = this.reverse;
    if (!r) return;
    switch (reason) {
      case 'stalled': {
        const at = this.endReverse(r, r.seekTarget);
        this.pulse('warp-cancel');
        this.announce(`Reverse time warp unavailable, skipped back to ${spokenTime(at)}`);
        this.beginLanding(r, at, performance.now());
        return;
      }
      case 'user-play':
        // Playing already: only move it to the frame that was on screen; the reverse picture stays
        // until the video presents a playing frame.
        this.endReverse(r);
        this.releaseOnPlayingFrame();
        this.settleHold(r);
        this.measure('reverse', performance.now());
        this.watchHandoff();
        break;
      case 'external-seek':
        this.reverse = null;
        r.run.dispose();
        this.set({ mode: 'idle', warp: null });
        this.reverseBackend?.release('landed'); // the user's seek is in flight
        this.restorePlayState(r);
        this.settleHold(r);
        break;
      case 'superseded':
        this.endReverse(r);
        this.reverseBackend?.release('landed');
        this.restorePlayState(r);
        this.settleHold(r);
        return;
      case 'source-change':
      case 'dispose':
        this.reverse = null;
        r.run.dispose();
        this.reverseBackend?.release('now');
        this.releaseHold();
        if (reason === 'source-change') this.set({ mode: 'idle', warp: null });
        return;
    }
    this.pulse('warp-cancel');
    this.announce('Time warp cancelled');
  }

  // --------------------------------------------------------- HANDOFF / LANDING
  /** Called with every warp → playback handoff measured (dev builds also log it). */
  onHandoff = (listener: (sample: HandoffSample) => void): (() => void) => {
    this.handoffListeners.add(listener);
    return () => this.handoffListeners.delete(listener);
  };

  /** Measure from `completeAt` to the first uninterrupted normal playback frame (handoff.ts). */
  private measure(direction: HandoffSample['direction'], completeAt: number): void {
    this.stopMeter?.();
    const m = this.media;
    if (!m) return;
    this.stopMeter = measureHandoff(m, direction, completeAt, { ...HANDOFF_DEFAULTS, warpRate: this.opts.warpRate }, (sample) => {
      this.stopMeter = null;
      if (sample.outcome === 'cancelled') return;
      this.handoffs.push(sample);
      if (this.handoffs.length > 20) this.handoffs.shift();
      for (const l of this.handoffListeners) l(sample);
      if (import.meta.env?.DEV && typeof window !== 'undefined') {
        const result = sample.ms === null ? sample.outcome : `${Math.round(sample.ms)} ms`;
        console.info(`[ASTRO] ${direction} warp → playback: ${result} to the first uninterrupted frame (${sample.interruptions} interruptions)`);
      }
    });
  }

  /**
   * Normal playback can go on from `at`: the seek has settled, the element has data for the next
   * frames, and RESUME_AHEAD seconds past it are buffered. A completed seek alone isn't enough.
   */
  private playbackReady(at: number): boolean {
    const m = this.media;
    if (!m || m.seeking || m.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    return this.isBuffered(at, at + RESUME_AHEAD);
  }

  private beginLanding(r: RestoreState, at: number, completeAt: number): void {
    this.endLanding();
    this.landing = {
      origRate: r.origRate,
      wasPaused: r.wasPaused,
      wasFrozen: r.wasFrozen,
      at,
      startedAt: performance.now(),
      completeAt,
      buffering: false,
    };
    this.landingTimer = setInterval(() => this.checkLanding(), TICK_MS);
    this.checkLanding();
  }

  /** Polled (and on seeked / progress): hand back once playback is ready, or after the timeout. */
  private checkLanding(): void {
    const l = this.landing;
    if (!l) return;
    const waited = performance.now() - l.startedAt;
    if (this.playbackReady(l.at) || waited > LANDING_TIMEOUT_MS || document.hidden) {
      this.completeLanding();
      return;
    }
    if (!l.buffering && waited > BUFFERING_DELAY_MS) {
      l.buffering = true;
      this.set({ landingBuffering: true });
    }
  }

  /** Clear the landing state (timer, loader); returns it. */
  private endLanding(): Landing | null {
    const l = this.landing;
    if (!l) return null;
    this.landing = null;
    clearInterval(this.landingTimer);
    if (this.snap.landingBuffering) this.set({ landingBuffering: false });
    return l;
  }

  /**
   * Resume as before the warp. Playing: play now, and the reverse picture stays until the video
   * presents a playing frame; paused: it stays until the landed frame is on screen.
   */
  private completeLanding(): void {
    const l = this.endLanding();
    if (!l) return;
    if (l.wasPaused) {
      this.restorePlayState(l, l.at);
      this.handoffPending = false;
      this.releaseHold();
      this.reverseBackend?.release('landed');
      return;
    }
    this.releaseOnPlayingFrame();
    const m = this.media;
    if (m?.paused && !m.ended) {
      this.playInternally().catch(() => {
        this.handoffPending = false;
        this.releaseHold();
        this.reverseBackend?.release('landed');
      });
    }
    this.settleHold(l);
    this.measure('reverse', l.completeAt);
    this.watchHandoff();
  }

  // ------------------------------------------------------- QUALITY / GUARD
  /** The quality pin for Forward Warps registers itself (TemporalContext.tsx). */
  setQualityLock(lock: QualityLock | null): void {
    this.qualityLock = lock;
  }

  /** The viewer picked a quality during a pin: keep their choice, never go back to Auto for it. */
  forgetQualityPin(): void {
    clearTimeout(this.unpinTimer);
    this.unpin = null;
    if (this.snap.qualityPinned) this.set({ qualityPinned: false });
  }

  /** Hold Auto on the playing rendition for this warp (kept if a pin from a recent warp is still on). */
  private pinQuality(): void {
    clearTimeout(this.unpinTimer);
    if (this.unpin) return;
    const unpin = this.qualityLock?.pin() ?? null;
    if (!unpin) return;
    this.unpin = unpin;
    this.set({ qualityPinned: true });
  }

  /** Back to Auto — after UNPIN_DELAY_MS, once 1× playback has settled, or `now` (teardown). */
  private restoreQuality(now: boolean): void {
    if (!this.unpin) return;
    clearTimeout(this.unpinTimer);
    const release = () => {
      const unpin = this.unpin;
      this.unpin = null;
      unpin?.();
      if (this.snap.qualityPinned) this.set({ qualityPinned: false });
    };
    if (now) release();
    else this.unpinTimer = setTimeout(release, UNPIN_DELAY_MS);
  }

  /**
   * The decoder-underflow case: playing, not seeking, the element without data for the next frames
   * while RESUME_AHEAD seconds past the playhead are buffered. Normal loading (data missing) and a
   * pause never match.
   */
  private decoderStarved(): boolean {
    const m = this.media;
    if (!m || m.paused || m.seeking || m.ended || m.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) return false;
    return this.isBuffered(m.currentTime, m.currentTime + RESUME_AHEAD);
  }

  /**
   * The picture is frozen while the clock runs on: no frame presented for `ms` although media time
   * has moved past the last one (by at least half what `ms` plays), with RESUME_AHEAD buffered.
   */
  private pictureFrozen(ms: number): boolean {
    const m = this.media;
    const w = this.frameWatch;
    if (!m || !w || m.paused || m.seeking || m.ended || document.hidden) return false;
    if (performance.now() - w.lastAt < ms) return false;
    if (m.currentTime - w.lastTime < (ms / 1000) * 0.5 * m.playbackRate) return false;
    return this.isBuffered(m.currentTime, m.currentTime + RESUME_AHEAD);
  }

  private watchFrames(): void {
    const m = this.media;
    if (!m || this.frameWatch || typeof m.requestVideoFrameCallback !== 'function') return;
    const w = { handle: 0, lastAt: performance.now(), lastTime: m.currentTime };
    const onFrame = (_now: number, meta: VideoFrameMeta) => {
      if (this.frameWatch !== w) return;
      w.lastAt = performance.now();
      w.lastTime = meta.mediaTime;
      w.handle = m.requestVideoFrameCallback!(onFrame);
    };
    w.handle = m.requestVideoFrameCallback(onFrame);
    this.frameWatch = w;
  }

  private unwatchFrames(): void {
    const w = this.frameWatch;
    if (!w) return;
    this.frameWatch = null;
    this.media?.cancelVideoFrameCallback?.(w.handle);
  }

  /** Watch normal playback for GUARD_WINDOW_MS after a handoff; at most one recovery per handoff. */
  private watchHandoff(): void {
    this.guardUntil = performance.now() + GUARD_WINDOW_MS;
    this.starvedSince = null;
    this.guardUsed = false;
    clearInterval(this.guardTimer);
    this.guardTimer = setInterval(() => this.checkGuard(), TICK_MS);
    this.watchFrames();
  }

  private stopGuard(): void {
    clearInterval(this.guardTimer);
    this.guardTimer = undefined;
    this.starvedSince = null;
    if (!this.session) this.unwatchFrames();
  }

  private checkGuard(): void {
    const now = performance.now();
    if (now > this.guardUntil || this.session || this.reverse || this.landing) {
      if (now > this.guardUntil) this.stopGuard();
      return;
    }
    if (this.decoderStarved()) this.starvedSince ??= now;
    else this.starvedSince = null;
    const starved = this.starvedSince !== null && now - this.starvedSince >= UNDERFLOW_MS;
    if ((!starved && !this.pictureFrozen(FROZEN_MS)) || this.guardUsed) return;
    this.guardUsed = true;
    this.stopGuard();
    // The smallest flush: a seek to where playback is. Position and A/V sync come back with it.
    const m = this.media;
    if (!m || !this.store) return;
    this.recoveries++;
    void this.store.seek(m.currentTime).catch(() => undefined);
    if (import.meta.env?.DEV && typeof window !== 'undefined') console.info(`[ASTRO] decoder underflow: flushed at ${m.currentTime.toFixed(2)} s`);
  }

  // ------------------------------------------------------------ FREEZE FIELD
  /** Enter the freeze field over the held frame. Driven by deliberate pauses only (see onPause). */
  private enterFreeze(opts: { at?: number; silent?: boolean } = {}): void {
    const m = this.media;
    if (!m || this.snap.mode === 'frozen') return;
    const at = opts.at ?? m.currentTime;
    clearTimeout(this.thawTimer);
    this.set({ mode: 'frozen', frozenAt: at, thawing: false });
    if (!opts.silent) this.announce(`Freeze field active. Time locked at ${spokenTime(at)}`);
  }

  /** Release the freeze field (playback resumed or ended); plays the thaw animation. */
  private thaw(): void {
    if (this.snap.mode !== 'frozen') return;
    this.set({ mode: 'idle', frozenAt: null, thawing: true });
    clearTimeout(this.thawTimer);
    this.thawTimer = setTimeout(() => this.set({ thawing: false }), THAW_MS);
    this.announce('Freeze field released');
  }

  /**
   * Without source metadata, estimate the frame rate (for the T-LOCK frame counter) from
   * presented frames during 1x playback (requestVideoFrameCallback), snapping to common
   * rates. Until then the configurable fallback is used.
   */
  private detectFrameRate(): (() => void) | undefined {
    const m = this.media;
    if (!m || typeof m.requestVideoFrameCallback !== 'function') return undefined;
    const deltas: number[] = [];
    let last: VideoFrameMeta | null = null;
    let handle = 0;
    let stopped = false;
    const onFrame = (_now: number, meta: VideoFrameMeta) => {
      if (stopped) return;
      if (last && !m.paused && m.playbackRate === 1 && meta.presentedFrames === last.presentedFrames + 1) {
        const d = meta.mediaTime - last.mediaTime;
        if (d > 0.005 && d < 0.2) deltas.push(d);
      }
      last = meta;
      if (deltas.length >= 30) {
        const sorted = [...deltas].sort((a, b) => a - b);
        const raw = 1 / sorted[Math.floor(sorted.length / 2)];
        const snapped = COMMON_FPS.find((f) => Math.abs(f - raw) / f < 0.03) ?? Math.round(raw);
        this.set({ fps: snapped, fpsSource: 'detected' });
        return;
      }
      handle = m.requestVideoFrameCallback!(onFrame);
    };
    handle = m.requestVideoFrameCallback(onFrame);
    return () => {
      stopped = true;
      m.cancelVideoFrameCallback?.(handle);
    };
  }
}
