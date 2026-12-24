import { describe, expect, it } from 'vitest';

import { levelMergingRoadsJob } from '@/world/roads/mergeLevels';
import type { RoadCrossing, RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { LocalPoint } from '@/world/types';

/** A deck through `line`, sampled every 5 m or so, over ground at 0. */
function way(roadId: string, line: LocalPoint[], width: number, heightAt: (point: LocalPoint) => number): RoadElevationProfile {
  const samples: RoadElevationProfile['samples'] = [];
  let along = 0;
  for (let index = 1; index < line.length; index += 1) {
    const a = line[index - 1];
    const b = line[index];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.ceil(length / 5);
    for (let step = index === 1 ? 0 : 1; step <= steps; step += 1) {
      const point = { x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps };
      samples.push({ distanceAlong: along + (length * step) / steps, point, height: heightAt(point), grade: 0 });
    }
    along += length;
  }
  return { roadId, structure: 'bridge', layer: 1, width, unresolvedCrossings: [], samples };
}

function level(list: RoadElevationProfile[], crossings: RoadCrossing[] = []) {
  const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
  const job = levelMergingRoadsJob(profiles, crossings, { snap: 0.75, clearance: 5, isCarriageway: (roadId) => !roadId.startsWith('path') });
  while (!job.next().done) { /* to completion */ }
  return (roadId: string, x: number) => profiles.get(roadId)!.samples
    .reduce((best, sample) => (Math.abs(sample.point.x - x) < Math.abs(best.point.x - x) ? sample : best)).height;
}

describe('levelMergingRoadsJob', () => {
  // A slip road off a motorway bridge, one in ten away from it: the kerbs are 5 m apart
  // 140 m on, and it falls away from the node, a metre down where they part.
  const motorway = () => way('motorway', [{ x: -100, z: 0 }, { x: 0, z: 0 }, { x: 300, z: 0 }], 12, () => 8);
  const slip = (fall = 0.007) => way('slip', [{ x: 0, z: 0 }, { x: 300, z: 30 }], 6, ({ x }) => 8 - x * fall);
  const split = () => {
    const whole = motorway();
    return [
      way('before', [{ x: -100, z: 0 }, { x: 0, z: 0 }], 12, () => 8),
      way('motorway', [{ x: 0, z: 0 }, { x: 300, z: 0 }], whole.width, () => 8),
    ];
  };

  it('keeps a slip road level with its motorway until they have parted', () => {
    const height = level([...split(), slip()]);
    for (let x = 0; x <= 120; x += 10) expect(height('slip', x)).toBeCloseTo(8, 1);
    expect(height('slip', 300)).toBeCloseTo(8 - 300 * 0.007, 6);
    // The motorway never moves for it.
    for (let x = 0; x <= 300; x += 20) expect(height('motorway', x)).toBe(8);
  });

  it('comes back to its own height without a break in the grade', () => {
    const height = level([...split(), slip()]);
    for (let x = 5; x <= 300; x += 5) expect(Math.abs(height('slip', x) - height('slip', x - 5))).toBeLessThanOrEqual(0.08 * 5 + 1e-6);
  });

  it('keeps two that part for different levels together only while the one overlaps the other', () => {
    const height = level([...split(), slip(0.03)]);
    for (let x = 0; x <= 40; x += 5) expect(height('slip', x)).toBeCloseTo(8, 1);
    // Down to its own level from there, and not down along the other to where they part.
    expect(height('slip', 240)).toBeCloseTo(8 - 240 * 0.03, 1);
    for (let x = 5; x <= 300; x += 5) expect(Math.abs(height('slip', x) - height('slip', x - 5))).toBeLessThanOrEqual(0.08 * 5 + 1e-6);
  });

  it('is not held by a road that passes under it', () => {
    // Its own point right under one of the slip road's, six metres down.
    const under = way('under', [{ x: 60, z: -50 }, { x: 60, z: 6 }, { x: 60, z: 80 }], 8, () => 1);
    const height = level([...split(), way('slip', [{ x: 0, z: 0 }, { x: 60, z: 6 }, { x: 300, z: 30 }], 6, ({ x }) => 8 - x * 0.007), under]);
    expect(height('slip', 60)).toBeCloseTo(8, 1);
  });

  it('leaves the node where it is, however short the stretch', () => {
    const height = level([...split(), slip(0.06)]);
    expect(height('slip', 0)).toBe(8);
  });

  it('leaves a road met part way at the height it is met at', () => {
    const joining = way('joining', [{ x: 150, z: 15 }, { x: 150, z: 80 }], 6, () => 8 - 150 * 0.007);
    const height = level([...split(), way('slip', [{ x: 0, z: 0 }, { x: 150, z: 15 }, { x: 300, z: 30 }], 6, ({ x }) => 8 - x * 0.007), joining]);
    expect(height('slip', 150)).toBeCloseTo(8 - 150 * 0.007, 6);
  });

  it('stays out of the headroom of what passes over', () => {
    const over = way('over', [{ x: 100, z: -50 }, { x: 100, z: 80 }], 8, () => 12.3);
    const crossing: RoadCrossing = { roadId: 'over', otherRoadId: 'slip', point: { x: 100, z: 10 }, distanceAlong: 60, otherDistanceAlong: 100.5, resolution: 'road' };
    const height = level([...split(), slip(), over], [crossing]);
    // Already under a clearance: it is not brought nearer.
    expect(height('slip', 100)).toBeCloseTo(7.3, 1);
  });
});
