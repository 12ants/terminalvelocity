import { describe, expect, it } from 'vitest';

import { lowerOverliftedRoadsJob } from '@/world/roads/overliftedRoads';
import type { RoadCrossing, RoadElevationProfile } from '@/world/roads/roadElevationProfile';

const LIMITS = { snap: 0.75, slope: 0.06, clearance: 5 };

/** A way along x from `from` to `to`, sampled every 5 m, over ground at `groundAt`. */
function way(
  roadId: string, from: number, to: number, structure: 'bridge' | 'ground',
  heightAt: (x: number) => number, groundAt: (x: number) => number, z = 0,
): RoadElevationProfile {
  const count = Math.round(Math.abs(to - from) / 5);
  return {
    roadId, structure, layer: structure === 'bridge' ? 1 : 0, width: 8, unresolvedCrossings: [],
    samples: Array.from({ length: count + 1 }, (_, index) => {
      const x = from + ((to - from) * index) / count;
      return { distanceAlong: index * 5, point: { x, z }, height: heightAt(x), grade: groundAt(x) };
    }),
  };
}

function lower(list: RoadElevationProfile[], crossings: RoadCrossing[] = [], footways: readonly string[] = []) {
  const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
  const job = lowerOverliftedRoadsJob(profiles, crossings, LIMITS, (roadId) => !footways.includes(roadId));
  while (!job.next().done) { /* to completion */ }
  return (roadId: string, x: number) => profiles.get(roadId)!.samples
    .reduce((best, sample) => (Math.abs(sample.point.x - x) < Math.abs(best.point.x - x) ? sample : best)).height;
}

describe('lowerOverliftedRoadsJob', () => {
  // Gullmarsplan's trunk road: a bridge over a road 12 m up in the valley, landing on a hill
  // 20 m high at x = 200 twenty metres up in the air, and a street propped up to meet it.
  const ground = (x: number) => Math.max(0, Math.min(20, (x - 100) / 5));
  const bridge = () => way('bridge', 0, 200, 'bridge', (x) => 10 + x * 0.15, ground);
  const street = () => way('street', 200, 600, 'ground', (x) => 20 + Math.max(0, 20 - (x - 200) * 0.06), ground);
  const under = () => way('under', 0, 100, 'bridge', () => 12, () => 0, 500);
  const crossing: RoadCrossing = {
    roadId: 'bridge', otherRoadId: 'under', point: { x: 100, z: 0 }, distanceAlong: 100, otherDistanceAlong: 50, resolution: 'road',
  };

  it('lands a deck on the hill it was carried twenty metres over', () => {
    const height = lower([bridge(), street(), under()], [crossing]);
    // Within a metre or so of the ground where it lands, and the street back on it.
    expect(height('bridge', 200)).toBeLessThan(22);
    expect(height('street', 200)).toBe(height('bridge', 200));
    expect(height('street', 400)).toBeLessThan(21.5);
    for (let x = 200; x <= 600; x += 20) expect(height('street', x)).toBeGreaterThanOrEqual(20);
  });

  it('keeps the clearance over what passes under it, and the height it starts at', () => {
    const height = lower([bridge(), street(), under()], [crossing]);
    for (const x of [90, 95, 100, 105, 110]) expect(height('bridge', x)).toBeGreaterThanOrEqual(12 + LIMITS.clearance);
    // Its other end meets nothing here, so it stays.
    expect(height('bridge', 0)).toBe(10);
  });

  it('only ever lowers, without a step', () => {
    const before = [bridge(), street()];
    const height = lower([bridge(), street(), under()], [crossing]);
    for (const profile of before) {
      profile.samples.forEach((sample, index) => {
        const here = height(profile.roadId, sample.point.x);
        expect(here).toBeLessThanOrEqual(sample.height + 1e-9);
        const next = profile.samples[index + 1];
        if (next) expect(Math.abs(height(profile.roadId, next.point.x) - here) / 5).toBeLessThan(0.2);
      });
    }
  });

  it('leaves a bridge\'s footway to follow the bridge, and is not held up by it', () => {
    const walk = () => way('walk', 0, 200, 'bridge', (x) => 10 + x * 0.15, ground);
    const height = lower([bridge(), street(), under(), walk()], [crossing], ['walk']);
    expect(height('walk', 150)).toBeCloseTo(32.5, 6);
    // At one node with it at both ends, and the bridge still comes down.
    expect(height('bridge', 200)).toBeLessThan(22);
  });

  it('leaves a high bridge its span over a valley with nothing in it', () => {
    // 40 m over the water between two hills: high over its ground, and as low as it goes.
    const valley = (x: number) => (x <= 0 || x >= 300 ? 40 : 0);
    const span = () => way('span', 0, 300, 'bridge', () => 40, valley);
    const height = lower([span(), way('west', 0, -100, 'ground', () => 40, () => 40), way('east', 300, 400, 'ground', () => 40, () => 40)]);
    for (let x = 0; x <= 300; x += 25) expect(height('span', x)).toBe(40);
  });

  it('lets down what was lifted only to meet it, onto the ground', () => {
    // 4 m up at the end the bridge's street comes down to, and on level ground from there.
    const on = () => way('on', 600, 900, 'ground', (x) => 20 + Math.max(0, 4 - (x - 600) * 0.06), () => 20);
    const held = () => way('street', 200, 600, 'ground', (x) => 24 + Math.max(0, 16 - (x - 200) * 0.06), ground);
    const height = lower([bridge(), held(), on(), under()], [crossing]);
    for (let x = 600; x <= 900; x += 20) expect(height('on', x)).toBeCloseTo(20, 1);
    expect(height('street', 600)).toBeCloseTo(20, 1);
  });

  it('leaves a ramp that joins it low as it is', () => {
    const ramp = () => way('ramp', 600, 700, 'ground', (x) => 20 + Math.max(0, 2 - (x - 600) * 0.04), () => 20);
    const held = () => way('street', 200, 600, 'ground', (x) => 22 + Math.max(0, 18 - (x - 200) * 0.06), ground);
    const height = lower([bridge(), held(), ramp(), under()], [crossing]);
    expect(height('ramp', 600)).toBe(22);
    expect(height('street', 600)).toBe(22);
  });

  it('is laid on a line of its own, not on the lumps of the one it comes down from', () => {
    const lumpy = way('street', 200, 600, 'ground', (x) => 20 + Math.max(0, 20 - (x - 200) * 0.06) + (x === 260 ? 1 : 0), ground);
    const height = lower([bridge(), lumpy, under()], [crossing]);
    expect(Math.abs(height('street', 260) - (height('street', 255) + height('street', 265)) / 2)).toBeLessThan(0.05);
  });

  it('stays up where it runs into a road that is not coming down', () => {
    // A street on the ground, no lift of its own, meets the propped-up one at its far end.
    const fixed = way('fixed', 200, 150, 'ground', () => 40, () => 40);
    const height = lower([way('up', 200, 400, 'ground', () => 40, () => 20), fixed]);
    expect(height('up', 200)).toBe(40);
    // Down from there no steeper than the road grade.
    expect(height('up', 250)).toBeGreaterThanOrEqual(40 - 50 * LIMITS.slope);
    expect(height('up', 400)).toBeLessThan(40 - 200 * LIMITS.slope + 1.5);
  });
});
