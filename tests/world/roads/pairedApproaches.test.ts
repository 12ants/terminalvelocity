import { describe, expect, it } from 'vitest';

import { levelPairedApproachesJob } from '@/world/roads/pairedApproaches';
import type { RoadCrossing, RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { LocalPoint } from '@/world/types';

/** A raised street along x at `z`, sampled every 5 m, over ground at 0. */
function way(roadId: string, fromX: number, toX: number, z: number, heightAt: (x: number) => number, width = 8): RoadElevationProfile {
  const steps = Math.round(Math.abs(toX - fromX) / 5);
  return {
    roadId, structure: 'ground', layer: 0, width, unresolvedCrossings: [],
    samples: Array.from({ length: steps + 1 }, (_, step) => {
      const x = fromX + ((toX - fromX) * step) / steps;
      return { distanceAlong: Math.abs(x - fromX), point: { x, z }, height: heightAt(x), grade: 0 };
    }),
  };
}

function level(list: RoadElevationProfile[], { crossings = [], roads = [] }: { crossings?: RoadCrossing[]; roads?: Array<{ id: string; points: LocalPoint[] }> } = {}) {
  const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
  const job = levelPairedApproachesJob(profiles, crossings, {
    snap: 0.75, clearance: 4.7, isCarriageway: (roadId) => !roadId.startsWith('path'),
    sameRoad: (a, b) => a.split('-')[0] === b.split('-')[0], roads,
  });
  while (!job.next().done) { /* to completion */ }
  return (roadId: string, x: number) => profiles.get(roadId)!.samples
    .reduce((best, sample) => (Math.abs(sample.point.x - x) < Math.abs(best.point.x - x) ? sample : best)).height;
}

/** Down from 6 m at x 0 to the ground: the one ramp longer than the other. */
const long = (x: number) => Math.max(0, 6 - x * 0.05);
const short = (x: number) => Math.max(0, 6 - x * 0.058);

describe('levelPairedApproachesJob', () => {
  it('brings the lower carriageway of a raised road up to the other', () => {
    const height = level([way('main-east', 0, 200, 0, long), way('main-west', 200, 0, 11, short)]);
    for (let x = 0; x <= 60; x += 5) expect(height('main-west', x)).toBeCloseTo(long(x), 2);
    // The higher one stays where it is, and so does the ground.
    for (let x = 0; x <= 200; x += 5) expect(height('main-east', x)).toBe(long(x));
    expect(height('main-west', 110)).toBe(0);
    // Down to the ground without a step.
    for (let x = 5; x <= 200; x += 5) expect(Math.abs(height('main-west', x) - height('main-west', x - 5))).toBeLessThanOrEqual(0.09 * 5 + 1e-6);
  });

  it('leaves two roads of different kinds, and two at different levels', () => {
    const other = level([way('main-east', 0, 200, 0, long), way('slip-west', 0, 200, 11, short)]);
    expect(other('slip-west', 60)).toBe(short(60));
    const under = level([way('main-east', 0, 200, 0, () => 8), way('main-west', 0, 200, 11, () => 6)]);
    expect(under('main-west', 100)).toBe(6);
  });

  it('moves two pieces of one carriageway alike where they meet', () => {
    const height = level([way('main-east', 0, 200, 0, long), way('main-one', 0, 50, 11, short), way('main-two', 50, 200, 11, short)]);
    expect(height('main-one', 50)).toBeCloseTo(height('main-two', 50), 6);
    expect(height('main-one', 50)).toBeGreaterThan(short(50) + 0.2);
  });

  it('takes a side street that ends on it up with it, and is held by one that runs through on the ground', () => {
    const side = way('side', 0, 100, 0, () => short(40));
    side.samples = side.samples.map((sample) => ({ ...sample, point: { x: 40, z: 11 + sample.distanceAlong } }));
    const pair = () => [way('main-east', 0, 200, 0, long), way('main-west', 0, 200, 11, short)];
    const profiles = [...pair(), side];
    const height = level(profiles);
    expect(height('main-west', 40)).toBeGreaterThan(short(40) + 0.2);
    expect(profiles[2].samples[0].height).toBeCloseTo(height('main-west', 40), 6);
    expect(profiles[2].samples.at(-1)!.height).toBe(short(40));
    const held = level(pair(), { roads: [{ id: 'street', points: [{ x: 40, z: -50 }, { x: 40, z: 11 }, { x: 40, z: 60 }] }] });
    expect(held('main-west', 40)).toBe(short(40));
  });

  it('keeps the headroom under a bridge over it', () => {
    const over = way('bridge', 0, 5, 11, () => short(40) + 4.8);
    const crossing: RoadCrossing = { roadId: 'bridge', otherRoadId: 'main-west', distanceAlong: 2.5, otherDistanceAlong: 40, point: { x: 40, z: 11 }, resolution: 'road' };
    over.samples = over.samples.map((sample) => ({ ...sample, point: { x: 40, z: 8 + sample.distanceAlong } }));
    const height = level([way('main-east', 0, 200, 0, long), way('main-west', 0, 200, 11, short), over], { crossings: [crossing] });
    expect(height('main-west', 40)).toBeCloseTo(short(40) + 0.1, 6);
  });
});
