/** The frame history: slot ordering, timestamps, the memory bound and cleanup. */
import { describe, expect, it } from 'vitest';
import { FrameHistory } from '../../src/engine/reverse/history';
import { FakePicture, filledHistory, STEP } from './fakes';

describe('frame history', () => {
  it('keeps one frame per slot, with its exact timestamp, and closes a second one for the same slot', () => {
    const h = new FrameHistory(STEP, 10);
    const first = new FakePicture(30.0);
    const second = new FakePicture(30.1);
    expect(h.put(30.0, first)).toBe(true);
    expect(h.put(30.1, second)).toBe(false);
    expect(second.closed).toBe(true);
    expect(h.get(h.slotOf(30.2))).toMatchObject({ time: 30.0, picture: first });
  });

  it('maps media time to slots of one reverse step, boundaries included', () => {
    const h = new FrameHistory(STEP, 10);
    expect(h.slotOf(0)).toBe(0);
    expect(h.slotOf(STEP)).toBe(1);
    expect(h.slotOf(10)).toBe(30); // 30 · (1/3) in floating point
    expect(h.slotOf(9.99)).toBe(29);
  });

  it('lists missing slots newest first', () => {
    const { history } = filledHistory(20, 10);
    expect(history.missing(20, 10)).toEqual([]);
    history.clear();
    history.put(15, new FakePicture(15));
    const missing = history.missing(15.5, 14);
    expect(missing).toEqual([46, 44, 43, 42]);
  });

  it('never holds more than its capacity, dropping the frame farthest from the focus', () => {
    const h = new FrameHistory(STEP, 5);
    h.focus = () => 10;
    const pics = [8, 9, 10, 11, 12, 13].map((t) => new FakePicture(t));
    pics.forEach((p) => h.put(p.time, p));
    expect(h.size).toBe(5);
    expect(h.stats.peak).toBe(5);
    // 13 is the farthest from the focus (3 s ahead; 8 is 2 s behind): it goes.
    expect(pics.find((p) => p.time === 13)!.closed).toBe(true);
    expect(pics.filter((p) => p.closed)).toHaveLength(1);
  });

  it('closes a frame that would be the farthest at once, rather than another', () => {
    const h = new FrameHistory(STEP, 2);
    h.focus = () => 0;
    h.put(0, new FakePicture(0));
    h.put(1, new FakePicture(1));
    const far = new FakePicture(50);
    expect(h.put(50, far)).toBe(false);
    expect(far.closed).toBe(true);
    expect(h.size).toBe(2);
  });

  it('follows the playhead: a long playback keeps only the frames around it', () => {
    const h = new FrameHistory(STEP, 61);
    let playhead = 0;
    h.focus = () => playhead;
    const pics: FakePicture[] = [];
    for (let i = 0; i < 180 * 3; i++) {
      playhead = i * STEP + 0.01;
      const p = new FakePicture(playhead);
      pics.push(p);
      h.put(playhead, p);
    }
    expect(h.size).toBe(61);
    // The kept ones are the last 20 s.
    const kept = pics.filter((p) => !p.closed).map((p) => p.time);
    expect(Math.min(...kept)).toBeGreaterThan(playhead - 20.5);
  });

  it('clear() closes every frame it holds', () => {
    const { history, pictures } = filledHistory(20, 10);
    history.clear();
    expect(history.size).toBe(0);
    expect(pictures.every((p) => p.closed)).toBe(true);
  });
});
