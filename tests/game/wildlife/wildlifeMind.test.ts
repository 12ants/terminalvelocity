import { describe, expect, it } from 'vitest';
import {
  createGroundAnimal, createGull, shyDistance, startleGull, stepGroundAnimal, stepGull, type Danger, type GroundSurroundings,
} from '@/game/wildlife/wildlifeMind';
import type { GullSpot } from '@/game/wildlife/wildlifeSites';

const DT = 1 / 30;
const walker = (x: number, z: number, speed = 1.4): Danger => ({ x, z, speed, loud: false });
const surroundings = (over: Partial<GroundSurroundings> = {}): GroundSurroundings => ({
  open: () => true, passable: () => true, cover: () => false, danger: null, shot: null, ...over,
});
const spot = (seed: number) => ({ key: `t:${seed}`, x: 0, z: 0, seed });

describe.each(['deer', 'fox'] as const)('a %s', (kind) => {
  it('keeps to its own ground when left alone', () => {
    for (let seed = 1; seed < 12; seed += 1) {
      const animal = createGroundAnimal(kind, spot(seed));
      let furthest = 0;
      const moods = new Set<string>();
      for (let t = 0; t < 180; t += DT) {
        stepGroundAnimal(animal, DT, surroundings());
        moods.add(animal.mood);
        furthest = Math.max(furthest, Math.hypot(animal.x, animal.z));
      }
      expect(moods).toEqual(new Set(['rest', 'go']));
      expect(furthest).toBeGreaterThan(1);
      expect(furthest).toBeLessThan(kind === 'deer' ? 28 : 62);
    }
  });

  it('watches somebody come, and runs from them before they are on it', () => {
    const animal = createGroundAnimal(kind, spot(3));
    const from = shyDistance(kind, walker(0, 0));
    const before = surroundings({ danger: walker(from + 6, 0) });
    stepGroundAnimal(animal, DT, before);
    expect(animal.mood).toBe('watch');
    for (let t = 0; t < 12; t += DT) stepGroundAnimal(animal, DT, surroundings({ danger: walker(from - 1, 0) }));
    expect(Math.hypot(animal.x - from, animal.z)).toBeGreaterThan(from * 1.7);
    expect(animal.mood).not.toBe('flee');
  });

  it('runs to the trees rather than along the open', () => {
    const animal = createGroundAnimal(kind, spot(5));
    // Trees to one side of straight away.
    stepGroundAnimal(animal, DT, surroundings({ danger: walker(0, -6), cover: (x) => x > 15 }));
    expect(animal.mood).toBe('flee');
    expect(animal.target!.x).toBeGreaterThan(15);
  });

  it('never picks a way through what it cannot cross', () => {
    for (let seed = 1; seed < 20; seed += 1) {
      const animal = createGroundAnimal(kind, spot(seed));
      const passable = (_x: number, z: number) => z < 8;
      for (let t = 0; t < 6; t += DT) {
        stepGroundAnimal(animal, DT, surroundings({ danger: walker(animal.x, animal.z - 5), passable }));
        if (animal.target && animal.mood === 'flee' && passable(animal.x, animal.z)) {
          const cornered = Math.hypot(animal.target.x - animal.x, animal.target.z - animal.z) <= 6.01;
          expect(cornered || passable(animal.target.x, animal.target.z)).toBe(true);
        }
      }
    }
  });
});

it('hears a runner and a car further off than a walk', () => {
  expect(shyDistance('deer', walker(0, 0, 5))).toBeGreaterThan(shyDistance('deer', walker(0, 0, 1)));
  expect(shyDistance('deer', { x: 0, z: 0, speed: 15, loud: true })).toBeGreaterThan(shyDistance('deer', walker(0, 0, 5)));
});

describe('a gull', () => {
  const gullSpot = (seed: number, ashore = true): GullSpot => ({ key: `g:${seed}`, x: 25, z: 0, seed, home: { x: 0, z: 0 }, radius: 20, ashore });
  const calm = { seatY: 2, danger: null, shot: false, night: false };

  it('flies its circle over its seat and comes down on its spot again', () => {
    for (let seed = 1; seed < 16; seed += 1) {
      const gull = createGull(gullSpot(seed), 2, false);
      let landings = 0;
      let wasFlying = gull.flying;
      // Kept and asked about once: an expect a step is half a million of them.
      let [lowest, highest, furthest] = [Infinity, -Infinity, 0];
      for (let t = 0; t < 400; t += DT) {
        stepGull(gull, DT, calm);
        if (wasFlying && !gull.flying) {
          landings += 1;
          expect([gull.x, gull.y, gull.z]).toEqual([25, 2, 0]);
        }
        wasFlying = gull.flying;
        lowest = Math.min(lowest, gull.y);
        highest = Math.max(highest, gull.y);
        furthest = Math.max(furthest, Math.hypot(gull.x, gull.z));
      }
      expect(lowest).toBeGreaterThanOrEqual(2);
      expect(highest).toBeLessThan(32);
      expect(furthest).toBeLessThan(45);
      expect(landings).toBeGreaterThan(1);
    }
  });

  it('goes up when somebody comes close, and does not come down beside them', () => {
    const gull = createGull(gullSpot(2), 2, true);
    expect(gull.flying).toBe(false);
    const close = { ...calm, danger: walker(28, 0) };
    expect(stepGull(gull, DT, close)).toBe(true);
    for (let t = 0; t < 200; t += DT) stepGull(gull, DT, close);
    expect(gull.flying).toBe(true);
    expect(gull.landing).toBe(false);
  });

  it('follows another up after a moment', () => {
    const gull = createGull(gullSpot(2), 2, true);
    startleGull(gull, 0.5);
    stepGull(gull, DT, calm);
    expect(gull.flying).toBe(false);
    for (let t = 0; t < 1; t += DT) stepGull(gull, DT, calm);
    expect(gull.flying).toBe(true);
  });

  it('sits out the night', () => {
    const gull = createGull(gullSpot(4), 2, true);
    for (let t = 0; t < 300; t += DT) {
      stepGull(gull, DT, { ...calm, night: true });
      expect(gull.flying).toBe(false);
    }
  });
});
