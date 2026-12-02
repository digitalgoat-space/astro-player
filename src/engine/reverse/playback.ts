/**
 * Reverse Warp presentation: plays the frame history backwards on a steady clock.
 *
 * The clock runs at `rate`× in reverse from `from`; on every animation frame the slot under the
 * clock is drawn on the reverse surface (one draw per slot). The first frame is drawn synchronously
 * when the run is created, so the press answers on the same frame. The history owns the frames:
 * the presenter only draws them, so it holds nothing to release.
 *
 * A slot without a frame (never shown, not filled in yet) holds the picture and the clock on the
 * last frame — the run slows down, it never jumps — and is reported through `onNeed`, as are holes
 * up to `lookahead` seconds ahead of the clock, so they can be filled before they are due. Waiting
 * longer than `bufferingDelayMs` reports buffering; longer than `stallMs` ends the run (`onStall`).
 */
import type { FrameHistory, StoredFrame } from './history';

export interface PlaybackHost {
  present(frame: StoredFrame): void;
  requestFrame(cb: (now: number) => void): number;
  cancelFrame(handle: number): void;
  now(): number;
}

export interface PlaybackCallbacks {
  onProgress(position: number): void;
  onBuffering(on: boolean): void;
  /** The frame at the target is on screen. */
  onArrive(): void;
  /** Frames are missing and haven't come in time: the run can't go on. */
  onStall(): void;
  /** Slots in [oldest, newest] (media times) are wanted soon. */
  onNeed(newest: number, oldest: number): void;
}

export interface PlaybackOptions {
  from: number;
  to: number;
  rate: number;
  /** Media seconds below the clock checked for holes on every frame. */
  lookahead: number;
  stallMs: number;
  bufferingDelayMs: number;
  /** Whether holes can be filled at all (a background decoder exists); without, a hole stalls at once. */
  canFill: boolean;
}

/** Longest clock step per animation frame (s): a long jank slows the run instead of skipping it. */
const MAX_DT = 0.1;

export class ReversePlayback {
  private readonly history: FrameHistory;
  private readonly opts: PlaybackOptions;
  private readonly host: PlaybackHost;
  private readonly cb: PlaybackCallbacks;
  private to: number;
  private elapsed = 0;
  private last: number;
  private shown: StoredFrame | null = null;
  private shownSlot = Number.POSITIVE_INFINITY;
  private waitingSince: number | null = null;
  private buffering = false;
  /** Lowest slot already reported through onNeed, so a hole is asked for once. */
  private askedDownTo = Number.POSITIVE_INFINITY;
  private raf = 0;
  private done = false;
  private disposed = false;

  constructor(history: FrameHistory, opts: PlaybackOptions, host: PlaybackHost, cb: PlaybackCallbacks) {
    this.history = history;
    this.opts = opts;
    this.host = host;
    this.cb = cb;
    this.to = opts.to;
    this.last = host.now();
    // The frame on screen may have been presented this very instant, before it was copied: start
    // one slot down rather than wait for it.
    const top = history.slotOf(opts.from);
    if (!history.has(top)) this.shownSlot = top;
    this.step(0); // the first reverse frame, now
    if (!this.done) this.raf = host.requestFrame(this.frame);
  }

  /** Stack another span. */
  extend(to: number): void {
    if (this.done || to >= this.to) return;
    this.to = to;
  }

  /** The reverse clock's media position (for the playhead). */
  position(): number {
    return Math.max(this.to, this.opts.from - this.opts.rate * this.elapsed);
  }

  /** Media time of the frame on screen: where an interrupted run lands. */
  shownTime(): number {
    return this.shown?.time ?? this.opts.from;
  }

  /** Where the run will land: the target slot's frame if the history has it, else the target. */
  landingTime(): number {
    return this.history.get(this.history.slotOf(this.to))?.time ?? this.to;
  }

  get finished(): boolean {
    return this.done;
  }

  dispose(): void {
    this.done = true;
    this.disposed = true;
    this.host.cancelFrame(this.raf);
  }

  private frame = (now: number): void => {
    if (this.done) return;
    const dt = Math.min(MAX_DT, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.step(dt);
    if (!this.done) this.raf = this.host.requestFrame(this.frame);
  };

  private step(dt: number): void {
    const { from, rate } = this.opts;
    const h = this.history;
    const now = this.host.now();
    const target = Math.max(this.to, from - rate * (this.elapsed + dt));
    // Walk down from the slot on screen to the one under the clock; stop at the first hole.
    const top = Math.min(this.shownSlot - 1, h.slotOf(from));
    // The first step always shows a frame, even one slot below the clock (started one slot down).
    const bottom = this.shown ? h.slotOf(target) : Math.min(h.slotOf(target), top);
    let show: number | null = null;
    let hole: number | null = null;
    for (let k = top; k >= bottom; k--) {
      if (h.has(k)) show = k;
      else {
        hole = k;
        break;
      }
    }
    if (show !== null) this.draw(show);

    if (hole === null) {
      this.elapsed += dt;
      this.notWaiting();
    } else {
      // Hold at the hole's upper edge: the clock resumes from there once it is filled.
      const holdAt = Math.min(from, (hole + 1) * h.step);
      this.elapsed = Math.max(this.elapsed, (from - holdAt) / rate);
      this.need(holdAt);
      if (!this.opts.canFill) return this.stall();
      if (this.waiting(now)) return;
    }
    this.lookAhead();
    this.cb.onProgress(this.position());

    if (hole === null && target <= this.to && this.shownSlot === h.slotOf(this.to)) {
      this.done = true;
      this.host.cancelFrame(this.raf);
      queueMicrotask(() => {
        if (!this.disposed) this.cb.onArrive();
      });
    }
  }

  private draw(slot: number): void {
    const f = this.history.get(slot)!;
    this.shownSlot = slot;
    if (f === this.shown) return;
    this.shown = f;
    this.host.present(f);
  }

  /** Report holes from `newest` down to the lookahead (never below the target), once each. */
  private need(newest: number): void {
    const oldest = Math.max(this.to, newest - this.opts.lookahead);
    const low = this.history.slotOf(oldest);
    if (low >= this.askedDownTo) return;
    if (this.history.missing(newest, oldest).length === 0) return;
    this.askedDownTo = low;
    this.cb.onNeed(newest, oldest);
  }

  private lookAhead(): void {
    const p = this.position();
    if (p > this.to) this.need(p);
  }

  /** True when the run had to stop. */
  private waiting(now: number): boolean {
    this.waitingSince ??= now;
    const waited = now - this.waitingSince;
    if (!this.buffering && waited > this.opts.bufferingDelayMs) {
      this.buffering = true;
      this.cb.onBuffering(true);
    }
    if (waited > this.opts.stallMs) {
      this.stall();
      return true;
    }
    return false;
  }

  private notWaiting(): void {
    this.waitingSince = null;
    if (this.buffering) {
      this.buffering = false;
      this.cb.onBuffering(false);
    }
  }

  private stall(): void {
    this.done = true;
    this.host.cancelFrame(this.raf);
    // Deferred: a run can stall while it is being created, before its owner holds it.
    queueMicrotask(() => {
      if (!this.disposed) this.cb.onStall();
    });
  }
}
