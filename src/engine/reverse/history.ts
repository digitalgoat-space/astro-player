/**
 * The rolling frame history Reverse Warp plays from: copies of frames the player has already shown
 * (and, after a jump, frames decoded in the background), on a fixed media-time grid.
 *
 * Slot k covers media time [k·step, (k+1)·step) and holds at most one frame — the first one stored
 * for it, with its exact timestamp. `step` is the distance between reverse frames (warpRate /
 * reverseFps: 1/3 s at 10× and 30 fps), so a reverse run shows one slot per frame and the history
 * never stores more than it can show. At most `capacity` frames are held; past that, the frame
 * farthest from `focus()` (the playhead, or a reverse run's position) is closed and dropped.
 */

/** A retained frame copy (ImageBitmap in the browser). */
export interface Picture {
  close(): void;
}

export interface StoredFrame {
  /** Media time of the frame, in seconds. */
  readonly time: number;
  readonly picture: Picture;
}

/** Times this close to a slot boundary (s) count as inside the slot: float rounding of k·step. */
const EDGE = 1e-6;

export class FrameHistory {
  private readonly frames = new Map<number, StoredFrame>();
  /** Where frames are wanted most; eviction keeps the frames nearest it. */
  focus: () => number = () => 0;
  readonly stats = { stored: 0, closed: 0, peak: 0 };

  constructor(
    readonly step: number,
    readonly capacity: number,
  ) {}

  slotOf(time: number): number {
    return Math.floor(time / this.step + EDGE);
  }

  get size(): number {
    return this.frames.size;
  }

  get(slot: number): StoredFrame | undefined {
    return this.frames.get(slot);
  }

  has(slot: number): boolean {
    return this.frames.has(slot);
  }

  /**
   * Store a frame. A slot keeps its first frame, so a later one is closed at once; so is a frame
   * the bound evicts straight away (it was the farthest from the focus). Returns whether it was kept.
   */
  put(time: number, picture: Picture): boolean {
    const slot = this.slotOf(time);
    if (!(time >= 0) || this.frames.has(slot)) {
      picture.close();
      return false;
    }
    this.frames.set(slot, { time, picture });
    this.stats.stored++;
    while (this.frames.size > this.capacity) this.evictFarthest();
    this.stats.peak = Math.max(this.stats.peak, this.frames.size);
    return this.frames.has(slot);
  }

  /** Slots from `newest` down to `oldest` (times, inclusive) that hold no frame, newest first. */
  missing(newest: number, oldest: number): number[] {
    const out: number[] = [];
    for (let k = this.slotOf(newest); k >= Math.max(0, this.slotOf(oldest)); k--) if (!this.frames.has(k)) out.push(k);
    return out;
  }

  /** Close and drop every frame. */
  clear(): void {
    for (const f of this.frames.values()) this.close(f);
    this.frames.clear();
  }

  private evictFarthest(): void {
    const at = this.slotOf(this.focus());
    let worst = -1;
    let distance = -1;
    for (const k of this.frames.keys()) {
      // Ties go to the older frame: the one behind the playhead is the less likely to be shown.
      const d = Math.abs(k - at) + (k < at ? 0.5 : 0);
      if (d > distance) {
        distance = d;
        worst = k;
      }
    }
    const f = this.frames.get(worst);
    if (!f) return;
    this.frames.delete(worst);
    this.close(f);
  }

  private close(f: StoredFrame): void {
    f.picture.close();
    this.stats.closed++;
  }
}
