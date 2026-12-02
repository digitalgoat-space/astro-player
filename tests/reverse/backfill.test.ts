/**
 * Background backfill over a real 480p rung (synthetic test media), with a fake decoder: the frames it
 * stores, duplicate-request prevention, the memory bound, cleanup and cancellation.
 */
import { describe, expect, it } from 'vitest';
import { Backfill } from '../../src/engine/reverse/backfill';
import { FrameHistory } from '../../src/engine/reverse/history';
import { backfillHost, FakePicture, filledHistory, loadRendition, settle, STEP } from './fakes';

const ME = loadRendition('pattern', '480p');

async function idle(b: Backfill) {
  for (let i = 0; i < 50 && b.busy; i++) await settle();
  await settle();
}

describe('backfill', () => {
  it('fills every hole behind a seek with the first frame of each slot, from the segments covering it', async () => {
    const history = new FrameHistory(STEP, 61);
    history.focus = () => 60;
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(60, 50);
    await idle(b);
    expect(history.missing(60, 50)).toEqual([]);
    // 30 fps media: slot k holds the first frame at or after k / 3 s.
    for (let k = history.slotOf(50); k <= history.slotOf(60); k++) {
      const f = history.get(k)!;
      expect(f.time).toBeGreaterThanOrEqual(k * STEP - 1e-6);
      expect(f.time - k * STEP).toBeLessThan(1 / 30);
    }
    // Segments 12–15 (48–64 s), newest first; each decoded from its keyframe.
    expect(log.fetches).toEqual([15, 14, 13, 12]);
    expect(log.decoders.every((d) => d.decodedChunks.length === 0 || d.decodedChunks[0].type === 'key')).toBe(true);
    b.dispose();
  });

  it('makes no request at all when the history already covers the span', async () => {
    const { history } = filledHistory(31, 19);
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(30, 20);
    await idle(b);
    expect(log.fetches).toEqual([]);
    expect(log.decoders).toEqual([]);
  });

  it('fetches a segment once, however often its holes are asked for', async () => {
    const history = new FrameHistory(STEP, 61);
    history.focus = () => 30;
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(30, 24);
    b.request(30, 24);
    b.request(29, 25);
    await idle(b);
    b.request(30, 24);
    await idle(b);
    expect(log.fetches.sort()).toEqual([6, 7]);
    b.dispose();
  });

  it('decodes only the holes: slots playback already filled are left alone', async () => {
    const { history, pictures } = filledHistory(30, 26);
    history.focus = () => 30;
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(30, 22);
    await idle(b);
    expect(history.missing(30, 22)).toEqual([]);
    expect(pictures.every((p) => !p.closed)).toBe(true); // capture's copies kept
    // Segment 6 (24–28 s) only needed its first part; 7 (28–32 s) nothing: never fetched.
    expect(log.fetches).toEqual([6, 5]);
    b.dispose();
  });

  it('closes every decoded frame it does not keep; keeps its decoder for the next burst, closed on dispose', async () => {
    const history = new FrameHistory(STEP, 61);
    history.focus = () => 40;
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(40, 30);
    await idle(b);
    expect(log.frames.length).toBeGreaterThan(200);
    expect(log.frames.every((f) => f.closed)).toBe(true);
    expect(log.pictures).toHaveLength(history.size);
    // Idle, but kept for a while: the next holes reuse it instead of starting a new hardware decoder.
    expect(log.decoders.some((d) => !d.closed)).toBe(true);
    b.request(28, 24);
    await idle(b);
    expect(b.decodersCreated).toBe(1);
    expect(log.decoders).toHaveLength(1);
    b.dispose();
    expect(log.decoders.every((d) => d.closed)).toBe(true);
  });

  it('stays within the history bound', async () => {
    const history = new FrameHistory(STEP, 12);
    history.focus = () => 40;
    const log = backfillHost(ME);
    const b = new Backfill(history, log.host);
    b.request(40, 20);
    await idle(b);
    expect(history.stats.peak).toBeLessThanOrEqual(12);
    // Whatever was dropped was closed.
    const kept = new Set([...Array(200).keys()].map((k) => history.get(k)?.picture).filter(Boolean));
    expect(log.pictures.filter((p) => !kept.has(p)).every((p: FakePicture) => p.closed)).toBe(true);
    b.dispose();
  });

  it('a source change (dispose) mid-fetch stores nothing and decodes nothing', async () => {
    const history = new FrameHistory(STEP, 61);
    let release!: () => void;
    const log = backfillHost(ME, () => new Promise<void>((r) => (release = r)));
    const b = new Backfill(history, log.host);
    b.request(30, 26);
    await settle();
    expect(log.fetches).toHaveLength(1);
    b.dispose();
    release();
    await settle();
    await settle();
    expect(history.size).toBe(0);
    expect(log.decoders.every((d) => d.decodedChunks.length === 0)).toBe(true);
  });

  it('does nothing where the source cannot be decoded', async () => {
    const history = new FrameHistory(STEP, 61);
    const log = backfillHost(null);
    const b = new Backfill(history, log.host);
    b.request(30, 20);
    await settle();
    b.request(30, 20);
    await settle();
    expect(log.fetches).toEqual([]);
    expect(b.busy).toBe(false);
  });
});
