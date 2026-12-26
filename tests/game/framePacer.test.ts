import { describe, expect, it } from 'vitest';

import { createFramePacer, FIRST_TRY_MS, PACE_WINDOW_MS } from '@/game/framePacer';

/** A screen that refreshes every `refresh` ms, and a device whose frames take what `cost`
 * says: the game is asked at the first refresh after the last frame is done. */
function play(refresh: number, seconds: number, cost: (at: number, frame: number) => number, pacer = createFramePacer(), on = true) {
  const drawn: number[] = [];
  for (let now = 0; now < seconds * 1000;) {
    let busyUntil = now;
    if (pacer.due(now, on)) {
      busyUntil = now + cost(now, drawn.length);
      drawn.push(now);
    }
    do now += refresh; while (now < busyUntil - 1e-6);
  }
  const gaps = drawn.slice(1).map((at, index) => Math.round(at - drawn[index]));
  return { gaps, late: gaps.slice(Math.floor(gaps.length / 2)), pacer };
}
/** Some frames fit in one refresh of a 60 Hz screen and some do not: the stutter. */
const uneven = (_at: number, frame: number) => (frame % 2 ? 12 : 20);

describe('the frame pacer', () => {
  it('leaves a device that keeps up alone', () => {
    const { gaps, pacer } = play(1000 / 60, 10, () => 9);
    expect(new Set(gaps)).toEqual(new Set([17]));
    expect(pacer.hold()).toBe(1);
  });

  it('lets a rare long frame pass', () => {
    const { pacer } = play(1000 / 60, 20, (_at, frame) => (frame % 20 ? 9 : 60));
    expect(pacer.hold()).toBe(1);
  });

  it('draws every other refresh where frames miss every other one', () => {
    const off = play(1000 / 60, 7, uneven, undefined, false);
    expect(new Set(off.gaps)).toEqual(new Set([17, 33]));
    const { gaps } = play(1000 / 60, 7, uneven);
    const settled = gaps.slice(Math.ceil(PACE_WINDOW_MS / 17));
    expect(new Set(settled)).toEqual(new Set([33]));
  });

  it('goes on to twenty a second, and no slower', () => {
    expect(play(1000 / 60, 12, (_at, frame) => (frame % 2 ? 30 : 40)).late[0]).toBe(50);
    const slow = play(1000 / 60, 12, () => 70);
    expect(new Set(slow.late)).toEqual(new Set([83]));
    expect(slow.pacer.hold()).toBe(3);
  });

  it('finds the pace of a faster screen', () => {
    const { late, pacer } = play(1000 / 120, 14, (_at, frame) => (frame % 2 ? 7 : 12));
    expect(pacer.hold()).toBe(2);
    expect(new Set(late)).toEqual(new Set([17]));
  });

  it('speeds up again once it can, and tries less and less often while it cannot', () => {
    const { pacer } = play(1000 / 60, 7, uneven);
    expect(pacer.hold()).toBe(2);
    const back = play(1000 / 60, 40, (at) => (at < 5_000 ? 20 : 9));
    expect(back.pacer.hold()).toBe(1);

    const tries: number[] = [];
    let held = 1;
    const watched = createFramePacer();
    play(1000 / 60, 200, (at, frame) => {
      if (watched.hold() < held) tries.push(at);
      held = watched.hold();
      return uneven(at, frame);
    }, watched);
    expect(tries.length).toBeGreaterThan(1);
    expect(tries.length).toBeLessThan(5);
    expect(tries[0]).toBeGreaterThan(FIRST_TRY_MS);
    expect(tries[2] - tries[1]).toBeGreaterThan(tries[1] - tries[0]);
  });

  it('starts over after a gap no frame makes', () => {
    const pacer = createFramePacer();
    expect(pacer.due(0, true)).toBe(true);
    expect(pacer.due(30_000, true)).toBe(true);
    expect(pacer.hold()).toBe(1);
  });
});
