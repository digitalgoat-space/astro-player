/** Reverse playback from the frame history: order, timing, holes and refill, cleanup. */
import { describe, expect, it } from 'vitest';
import type { StoredFrame } from '../../src/engine/reverse/history';
import { ReversePlayback, type PlaybackOptions } from '../../src/engine/reverse/playback';
import { drive, FakePicture, FakeTime, filledHistory, settle, STEP } from './fakes';

const OPTIONS: Omit<PlaybackOptions, 'from' | 'to'> = {
  rate: 10,
  lookahead: 2,
  stallMs: 2500,
  bufferingDelayMs: 280,
  canFill: true,
};

function play(history: ReturnType<typeof filledHistory>['history'], from: number, to: number, opts: Partial<PlaybackOptions> = {}) {
  const time = new FakeTime();
  const shown: { time: number; at: number }[] = [];
  const events: string[] = [];
  const needs: [number, number][] = [];
  const positions: number[] = [];
  const run = new ReversePlayback(
    history,
    { ...OPTIONS, ...opts, from, to },
    {
      present: (f: StoredFrame) => shown.push({ time: f.time, at: time.now }),
      requestFrame: time.requestFrame,
      cancelFrame: time.cancelFrame,
      now: () => time.now,
    },
    {
      onProgress: (p) => positions.push(p),
      onBuffering: (on) => events.push(on ? 'buffering' : 'buffered'),
      onArrive: () => events.push(`arrive@${time.now}`),
      onStall: () => events.push('stall'),
      onNeed: (n, o) => needs.push([n, o]),
    },
  );
  return { time, run, shown, events, needs, positions };
}

describe('reverse playback from cached frames', () => {
  it('shows the first frame at once, then every cached frame in reverse chronological order', async () => {
    const { history } = filledHistory(31, 19);
    const { time, run, shown, events, needs } = play(history, 30.05, 20.05);
    // Synchronous: the press answers on the same frame.
    expect(shown).toHaveLength(1);
    expect(shown[0].time).toBeCloseTo(30, 6);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    const times = shown.map((s) => s.time);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeLessThan(times[i - 1]);
    expect(times).toHaveLength(31); // every slot from 30 down to 20
    expect(times.at(-1)).toBeCloseTo(20, 6);
    expect(run.shownTime()).toBeCloseTo(20, 6);
    // Everything was in the history: nothing was asked for, nothing waited.
    expect(needs).toEqual([]);
    expect(events.filter((e) => e === 'buffering')).toEqual([]);
  });

  it('runs at the warp speed: 10 s of media in about 1 s, a new frame every 1/30 s', async () => {
    const { history } = filledHistory(51, 39);
    const { time, shown, events, positions } = play(history, 50.0, 40.0);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    const arrivedAt = Number(events.find((e) => e.startsWith('arrive'))!.split('@')[1]);
    expect(arrivedAt).toBeGreaterThanOrEqual(1000 - 1e-6);
    expect(arrivedAt).toBeLessThanOrEqual(1000 + 2000 / 60);
    // The first frame lasts what is left of its slot; from then on one frame every 1/30 s.
    const gaps = shown.slice(2).map((s, i) => s.at - shown[i + 1].at);
    expect(gaps.length).toBeGreaterThan(25);
    for (const g of gaps) expect(g).toBeCloseTo(1000 / 30, 0);
    for (let i = 1; i < positions.length; i++) expect(positions[i]).toBeLessThanOrEqual(positions[i - 1]);
    expect(positions.at(-1)).toBe(40);
  });

  it('keeps real-time speed when it starts mid-slot', async () => {
    const { history } = filledHistory(51, 39);
    const { time, shown, events } = play(history, 50.2, 40.2);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    const arrivedAt = Number(events.find((e) => e.startsWith('arrive'))!.split('@')[1]);
    expect(arrivedAt).toBeGreaterThanOrEqual(1000 - 1000 / 60);
    expect(arrivedAt).toBeLessThanOrEqual(1000 + 2000 / 60);
    expect(shown[0].time).toBeCloseTo(50, 6);
    expect(shown.at(-1)!.time).toBeCloseTo(40, 6); // the slot holding 40.2
  });

  it('knows its landing frame before it starts (the video seeks there under the canvas)', () => {
    const { history } = filledHistory(31, 19);
    const { run } = play(history, 30.05, 20.05);
    expect(run.landingTime()).toBeCloseTo(20, 6);
    run.dispose();
  });

  it('stops cleanly at the beginning of the video', async () => {
    const { history } = filledHistory(6.2, 0);
    const { time, shown, events } = play(history, 6.2, 0);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    expect(shown.at(-1)!.time).toBe(0);
    expect(shown.map((s) => s.time).filter((t) => t < 0)).toEqual([]);
  });

  it('starts one slot down when the frame on screen was not copied yet', () => {
    const { history } = filledHistory(29.9, 19);
    const { shown, run } = play(history, 30.05, 20.05);
    expect(shown[0].time).toBeCloseTo(29 + 2 / 3, 6);
    run.dispose();
  });

  it('stacks a second press on the same clock', async () => {
    const { history } = filledHistory(31, 9, 100);
    const { time, run, shown, events } = play(history, 30, 20);
    await drive(time, () => shown.length >= 10);
    run.extend(10);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    expect(shown.at(-1)!.time).toBeCloseTo(10, 6);
    expect(shown).toHaveLength(61);
  });

  it('shows frames without owning them: the history still holds every one after the run', async () => {
    const { history, pictures } = filledHistory(31, 19);
    const { time, run, events } = play(history, 30, 20);
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    run.dispose();
    expect(pictures.every((p) => !p.closed)).toBe(true);
    expect(time.pendingFrames).toBe(0);
  });
});

describe('buffer exhaustion and refill', () => {
  it('asks for holes ahead of the clock, holds on the last frame, and continues once they are filled', async () => {
    // Played since 26 only (a seek): 26 → 20 is a hole.
    const { history } = filledHistory(31, 26);
    const { time, run, shown, events, needs } = play(history, 30, 20);
    await drive(time, () => needs.length > 0);
    expect(needs[0][1]).toBeGreaterThanOrEqual(20); // never below the target
    // The hole starts below 26 s: the clock stops at its upper edge, on the 26 s frame.
    await drive(time, () => run.position() <= 26 + 1e-9, 2000);
    const heldOn = shown.at(-1)!.time;
    expect(heldOn).toBeCloseTo(26, 6);
    // Still holding: the clock waits on the hole instead of jumping over it.
    await time.tick(200);
    expect(shown.at(-1)!.time).toBe(heldOn);
    expect(run.position()).toBeGreaterThanOrEqual(26 - 1e-9);
    // The backfill delivers: the run goes on, in order.
    const { pictures } = filledHistory(25.99, 19);
    for (const p of pictures) history.put(p.time, new FakePicture(p.time));
    await drive(time, () => events.some((e) => e.startsWith('arrive')));
    const times = shown.map((s) => s.time);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeLessThan(times[i - 1]);
    expect(times.at(-1)).toBeCloseTo(20, 6);
  });

  it('reports buffering only after a real wait, and stalls if the frames never come', async () => {
    const { history } = filledHistory(31, 26);
    const { time, events } = play(history, 30, 20);
    await drive(time, () => events.includes('stall'), 6000);
    expect(events.indexOf('buffering')).toBeGreaterThanOrEqual(0);
    expect(events.indexOf('buffering')).toBeLessThan(events.indexOf('stall'));
    expect(time.pendingFrames).toBe(0);
  });

  it('without a backfill a hole ends the run at once', async () => {
    const { history } = filledHistory(31, 26);
    const { time, events } = play(history, 30, 20, { canFill: false });
    await drive(time, () => events.includes('stall'), 2000);
    expect(events).not.toContain('buffering');
    expect(time.now).toBeLessThan(600);
  });

  it('reports nothing after it is disposed', async () => {
    const { history } = filledHistory(31, 19);
    const { time, run, events, shown } = play(history, 30, 20);
    await time.tick();
    run.dispose();
    const count = shown.length;
    await drive(time, () => false, 1500);
    await settle();
    expect(shown).toHaveLength(count);
    expect(events).toEqual([]);
  });
});
