import { describe, expect, it } from 'vitest';

import { bridgeLampsJob, railingProbeJob, type LampRailing } from '@/world/props/bridgeLamps';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import type { RailingSection } from '@/world/roads/bridgeRailings';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Three-metre sections along z from x = `from` to `to`, `y` up. */
function rail(from: number, to: number, z: number, y = 6): RailingSection[] {
  const count = Math.round((to - from) / 3);
  return Array.from({ length: count }, (_, index) => ({
    a: { x: from + index * 3, y, z, height: 1.15 },
    b: { x: from + (index + 1) * 3, y, z, height: 1.15 },
  }));
}
const railing = (sections: RailingSection[], kind = 'secondary'): LampRailing => ({
  road: { id: 'bridge', kind, width: 10, points: [{ x: 0, z: 0 }, { x: 300, z: 0 }] },
  sections,
  along: [[{ x: 0, z: 0 }, { x: 300, z: 0 }]],
});
const lampsOf = (railings: LampRailing[]) => run(bridgeLampsJob(railings, new PavementOccupancy()));

describe('lamps on bridges', () => {
  it('stand in the railing, evenly spaced from end to end', () => {
    const lamps = lampsOf([railing(rail(0, 300, 5))]);
    expect(lamps.length).toBeGreaterThan(3);
    for (const lamp of lamps) expect([lamp.z, lamp.y, lamp.onDeck, lamp.style]).toEqual([5, 6, true, 'deck']);
    const gaps = lamps.slice(1).map((lamp, index) => lamp.x - lamps[index].x);
    for (const gap of gaps) expect(gap).toBeCloseTo(gaps[0], 6);
  });

  it('face the road, from either side of it, and stagger across it', () => {
    const lamps = lampsOf([railing([...rail(0, 300, 5), ...rail(0, 300, -5)])]);
    for (const lamp of lamps) {
      // `facing` turns +z toward the carriageway in the middle.
      expect(Math.cos(lamp.facing)).toBeCloseTo(lamp.z > 0 ? -1 : 1, 6);
      const across = lamps.filter((other) => other.z !== lamp.z).map((other) => Math.abs(other.x - lamp.x));
      expect(Math.min(...across)).toBeGreaterThan(10);
    }
  });

  it('keep apart at a joint between two decks, and leave a short railing dark', () => {
    const lamps = lampsOf([railing(rail(0, 90, 5)), railing(rail(90.5, 180.5, 5))]);
    lamps.forEach((lamp, index) => {
      for (const other of lamps.slice(index + 1)) expect(Math.hypot(lamp.x - other.x, lamp.z - other.z)).toBeGreaterThanOrEqual(22);
    });
    expect(lampsOf([railing(rail(0, 18, 5))])).toEqual([]);
  });

  it('are tall ones on a motorway, and none are held back by a bridge on another level', () => {
    expect(lampsOf([railing(rail(0, 60, 5), 'motorway')])[0].style).toBe('arm');
    const alone = lampsOf([railing(rail(0, 60, 5))]).length;
    expect(lampsOf([railing(rail(0, 60, 5)), railing(rail(0, 60, 5, 14))])).toHaveLength(2 * alone);
  });
});

describe('railingProbeJob', () => {
  it('says where a railing stands by, and nothing past its reach or with no railing at all', () => {
    const railedAt = run(railingProbeJob([railing(rail(0, 90, 5))]));
    for (const x of [0, 15.9, 16.1, 47, 90]) expect(railedAt(x, 6.5), `${x}`).toBe(true);
    expect(railedAt(45, 8)).toBe(false);
    expect(railedAt(-3, 5)).toBe(false);
    // Off the west end, where a wrapped key would be the far side's.
    expect(railedAt(-1_000, 5)).toBe(false);
    expect(run(railingProbeJob([]))(0, 0)).toBe(false);
  });
});
