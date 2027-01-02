import { describe, expect, it } from 'vitest';

import type { RoadCrossing, RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import { levelLandingsJob, levelStreetMouthsJob } from '@/world/roads/streetMouths';
import type { WorldRoad } from '@/world/types';

/** A raised way from (x0, z0) to (x1, z1), sampled every 5 m, over ground at 0. */
function way(roadId: string, [x0, z0]: [number, number], [x1, z1]: [number, number], heightAt: (along: number) => number, width = 8): RoadElevationProfile {
  const length = Math.hypot(x1 - x0, z1 - z0);
  const steps = Math.round(length / 5);
  return {
    roadId, structure: 'bridge', layer: 1, width, unresolvedCrossings: [],
    samples: Array.from({ length: steps + 1 }, (_, step) => {
      const t = step / steps;
      return { distanceAlong: length * t, point: { x: x0 + (x1 - x0) * t, z: z0 + (z1 - z0) * t }, height: heightAt(length * t), grade: 0 };
    }),
  };
}

function level(list: RoadElevationProfile[], crossings: RoadCrossing[] = []) {
  const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
  const job = levelStreetMouthsJob(profiles, crossings, { snap: 0.75, isCarriageway: (roadId) => !roadId.startsWith('path') });
  while (!job.next().done) { /* to completion */ }
  return (roadId: string, along: number) => {
    const { samples } = profiles.get(roadId)!;
    const at = Math.max(1, samples.findIndex((sample) => sample.distanceAlong >= along - 1e-9));
    const [a, b] = [samples[at - 1], samples[at]];
    return a.height + ((b.height - a.height) * (along - a.distanceAlong)) / (b.distanceAlong - a.distanceAlong);
  };
}

/** A flat bridge 10 m wide along x, 6 m up, and a street down off the middle of it. */
const bridge = () => way('bridge', [-100, 0], [100, 0], () => 6, 10);
const side = (length = 60, slope = 0.07) => way('side', [0, 0], [0, length], (along) => 6 - along * slope);

describe('levelStreetMouthsJob', () => {
  it('meets a raised road level at its edge, and eases back to its own height', () => {
    const height = level([bridge(), side()]);
    for (const along of [0, 2.5, 5]) expect(height('side', along)).toBeCloseTo(6, 6);
    expect(height('side', 60)).toBeCloseTo(6 - 60 * 0.07, 6);
    let before = height('side', 5);
    for (let along = 6; along <= 60; along += 1) {
      const here = height('side', along);
      expect(before - here).toBeLessThanOrEqual(0.105 + 1e-6);
      expect(here).toBeGreaterThanOrEqual(6 - along * 0.07 - 1e-6);
      before = here;
    }
    // The road through is not moved.
    for (let along = 0; along <= 200; along += 5) expect(height('bridge', along)).toBe(6);
  });

  it('follows the road through where that climbs past the mouth of a slanting street', () => {
    const climbing = way('bridge', [-100, 0], [100, 0], (along) => 4 + along * 0.04, 10);
    const slanting = way('side', [0, 0], [40, 40], () => 8);
    // 5 m out from the middle is as far along: there the bridge is 0.2 m higher.
    expect(level([climbing, slanting])('side', Math.hypot(5, 5))).toBeCloseTo(8.2, 6);
  });

  it('makes a steep street a little steeper rather than leave a step, and no street a wall', () => {
    const rises = (height: ReturnType<typeof level>) => Array.from({ length: 59 }, (_, at) => height('side', at) - height('side', at + 1));
    const height = level([bridge(), side(60, 0.12)]);
    // It was 0.6 m.
    expect(6 - height('side', 5)).toBeLessThan(0.15);
    for (const rise of rises(height)) expect(rise).toBeLessThanOrEqual(0.15 + 1e-6);
    // At more than that already it is left as it was.
    const steep = level([bridge(), side(60, 0.16)]);
    for (let along = 0; along <= 60; along += 5) expect(steep('side', along)).toBeCloseTo(6 - along * 0.16, 6);
  });

  it('meets a small roundabout level, whose ring turns at the node', () => {
    // 35 degrees at the point where the street comes in.
    const west = way('ring', [-60, 42], [0, 0], () => 6, 10);
    const east = way('ring', [0, 0], [60, 0], () => 6, 10);
    const bend = west.samples[west.samples.length - 1].distanceAlong;
    const ring = { ...west, samples: [...west.samples, ...east.samples.slice(1).map((sample) => ({ ...sample, distanceAlong: sample.distanceAlong + bend }))] };
    const height = level([ring, way('side', [0, 0], [0, -60], (along) => 6 - along * 0.07)]);
    expect(height('side', 5)).toBeCloseTo(6, 6);
  });

  it('is raised over a road that passes under it, and not under one that passes over', () => {
    const crossing = (id: string): RoadCrossing => ({ roadId: id, otherRoadId: 'side', distanceAlong: 50, otherDistanceAlong: 10, point: { x: 0, z: 10 }, resolution: 'other' });
    const at = (id: string, up: number) => way(id, [-50, 10], [50, 10], () => up);
    expect(level([bridge(), side(), at('under', -2)], [crossing('under')])('side', 5)).toBeCloseTo(6, 6);
    expect(level([bridge(), side(), at('over', 11)], [crossing('over')])('side', 5)).toBeCloseTo(6 - 5 * 0.07, 6);
  });

  it('stops at the next junction, and under what crosses it', () => {
    const next = way('next', [-50, 30], [50, 30], () => 6 - 30 * 0.07);
    expect(level([bridge(), side(), next])('side', 30)).toBeCloseTo(6 - 30 * 0.07, 6);
    const over = way('over', [-50, 25], [50, 25], () => 12);
    const crossing: RoadCrossing = { roadId: 'over', otherRoadId: 'side', distanceAlong: 50, otherDistanceAlong: 25, point: { x: 0, z: 25 }, resolution: 'road' };
    expect(level([bridge(), side(), over], [crossing])('side', 20)).toBeCloseTo(6 - 20 * 0.07, 6);
  });

  it('leaves a slip road, a path and a street on the ground', () => {
    const slip = way('slip', [0, 0], [60, 20], (along) => 6 - along * 0.05);
    expect(level([bridge(), slip])('slip', 10)).toBeCloseTo(5.5, 6);
    const path = { ...side(), roadId: 'path' };
    expect(level([bridge(), path])('path', 5)).toBeCloseTo(6 - 5 * 0.07, 6);
  });
});

describe('levelLandingsJob', () => {
  /** A road down from the middle of a street 12 m wide along x, from 0 at the street's middle. */
  const down = () => way('down', [0, 0], [0, 80], (along) => -along * 0.07);
  const street = { id: 'street', kind: 'primary', width: 12, points: [{ x: -50, z: 0 }, { x: 0, z: 0 }, { x: 50, z: 0 }] };
  const land = (roads: WorldRoad[]) => {
    const profile = down();
    const own = { id: 'down', kind: 'primary', width: 8, points: profile.samples.map(({ point }) => point) };
    const job = levelLandingsJob(new Map([['down', profile]]), [...roads, own], [], { snap: 0.75, isCarriageway: () => true });
    while (!job.next().done) { /* to completion */ }
    return (along: number) => profile.samples.find((sample) => Math.abs(sample.distanceAlong - along) < 0.6)?.height;
  };

  it('keeps a road down out of a street nearly level until it is out of the street\'s lanes', () => {
    const height = land([street]);
    expect(height(5)!).toBeGreaterThan(-0.13);
    // And at its own height again further on.
    expect(height(80)!).toBeCloseTo(-5.6, 6);
  });

  it('leaves one that begins at a street\'s end as it was', () => {
    const height = land([{ ...street, points: street.points.slice(1) }]);
    expect(height(5)!).toBeCloseTo(-0.35, 6);
  });
});
