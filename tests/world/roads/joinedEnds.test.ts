import { describe, expect, it } from 'vitest';

import { joinLooseEndsJob } from '@/world/roads/joinedEnds';
import { type RoadElevationProfile, type RoadElevationSample } from '@/world/roads/roadElevationProfile';
import type { LocalPoint, WorldRoad } from '@/world/types';

const road = (id: string, points: LocalPoint[], extra: Partial<WorldRoad> = {}): WorldRoad => ({ id, kind: 'residential', width: 8, points, ...extra });
const samplesOf = (points: readonly LocalPoint[], heightAt: (along: number) => number): RoadElevationSample[] => {
  let along = 0;
  return points.map((point, index) => {
    if (index > 0) along += Math.hypot(point.x - points[index - 1].x, point.z - points[index - 1].z);
    return { point, distanceAlong: along, height: heightAt(along), grade: 0 };
  });
};
/** A ramp along x, `height` up, and the profiles after `roads` were joined to it. */
function join(height: number, roads: WorldRoad[], structure: 'ground' | 'bridge' = 'ground') {
  const ramp = road('ramp', [{ x: -50, z: 0 }, { x: 50, z: 0 }], { width: 10 });
  const profiles = new Map<string, RoadElevationProfile>([['ramp', {
    roadId: 'ramp', structure, layer: 0, width: 10, unresolvedCrossings: [], samples: samplesOf(ramp.points, () => height),
  }]]);
  const job = joinLooseEndsJob(profiles, [ramp, ...roads], {
    isCarriageway: ({ kind }) => kind !== 'path',
    layOnGround: ({ points }) => samplesOf(points, () => 0),
  });
  let step = job.next();
  while (!step.done) step = job.next();
  return { profiles, joined: step.value, side: profiles.get('side') };
}
const steepest = (samples: readonly RoadElevationSample[]) => Math.max(...samples.slice(1).map((sample, index) =>
  Math.abs(sample.height - samples[index].height) / (sample.distanceAlong - samples[index].distanceAlong)));

describe('joinLooseEndsJob', () => {
  /** Ends half a metre from the middle of the ramp, with no point of the ramp there. */
  const side = (length = 60, extra: Partial<WorldRoad> = {}) => road('side', [{ x: 3, z: length }, { x: 3, z: 0.5 }], extra);

  it('brings a street up to the ramp it ends on, level across the ramp\'s lanes', () => {
    const joined = join(1.4, [side()]);
    expect(joined.joined).toBe(1);
    const { samples, joins } = joined.side!;
    expect(joins).toEqual(['ramp']);
    for (const sample of samples) {
      if (sample.point.z < 5.4) expect(sample.height).toBeCloseTo(1.4, 6);
      if (sample.point.z > 45) expect(sample.height).toBeCloseTo(0, 6);
    }
    expect(steepest(samples)).toBeLessThan(0.085);
    // The ramp gives nothing up.
    expect(joined.profiles.get('ramp')!.samples.map((sample) => sample.height)).toEqual([1.4, 1.4]);
  });

  it('joins a street whose first point it is as well as one whose last', () => {
    const { samples } = join(1.4, [road('side', side().points.slice().reverse())]).side!;
    expect(samples[0].height).toBeCloseTo(1.4, 6);
    expect(samples[samples.length - 1].height).toBeCloseTo(0, 6);
  });

  it('is back on the ground by the next junction', () => {
    const corner = road('cross', [{ x: -30, z: 24 }, { x: 3, z: 24 }, { x: 30, z: 24 }]);
    const points = [{ x: 3, z: 60 }, { x: 3, z: 24 }, { x: 3, z: 0.5 }];
    const { samples } = join(1.4, [road('side', points), corner]).side!;
    for (const sample of samples) if (sample.point.z >= 24) expect(sample.height).toBeCloseTo(0, 6);
    expect(samples[samples.length - 1].height).toBeCloseTo(1.4, 6);
  });

  it('is as high as the ramp for as long as it runs in alongside on its lanes', () => {
    // Parting from it by 4m in 48: lanes over each other the whole way, 1m from the far end.
    const { samples } = join(1.4, [road('side', [{ x: 48, z: 5 }, { x: 0, z: 0.5 }])]).side!;
    for (const sample of samples) if (sample.point.x < 14) expect(sample.height).toBeCloseTo(1.4, 6);
    expect(steepest(samples)).toBeLessThan(0.085);
  });

  it('banks with the slope of the road it lies across', () => {
    // The ramp climbs 5% toward +x; the street comes in along -z, its right-hand kerb the higher.
    const ramp = road('ramp', [{ x: -20, z: 0 }, { x: 80, z: 0 }], { width: 10 });
    const profiles = new Map<string, RoadElevationProfile>([['ramp', {
      roadId: 'ramp', structure: 'ground', layer: 0, width: 10, unresolvedCrossings: [], samples: samplesOf(ramp.points, (along) => along * 0.05),
    }]]);
    for (const points of [side().points, side().points.slice().reverse()]) {
      const own = new Map(profiles);
      const job = joinLooseEndsJob(own, [ramp, road('side', points)], { isCarriageway: () => true, layOnGround: (way) => samplesOf(way.points, () => 0) });
      while (!job.next().done);
      const { samples } = own.get('side')!;
      const end = samples.find((sample) => sample.point.z === 0.5)!;
      expect(end.height).toBeCloseTo(1.15, 6);
      // +offset is to the right of -z's way on, toward +x, and to the left of +z's.
      expect(end.tilt).toBeCloseTo(points[0].z > 1 ? 0.4 : -0.4, 6);
      expect(samples.find((sample) => sample.point.z === 60)!.tilt ?? 0).toBeCloseTo(0, 6);
    }
  });

  it('is down by the lanes of a street that parts from it at a sharp angle', () => {
    // Both set out from (3, 40); the other bears off by 30 degrees.
    const other = road('other', [{ x: 3, z: 40 }, { x: 23, z: 5.4 }]);
    const points = [{ x: 3, z: 40 }, { x: 3, z: 0.5 }];
    const { samples } = join(1.4, [road('side', points), other]).side!;
    for (const sample of samples) if (sample.point.z > 27) expect(sample.height).toBeCloseTo(0, 6);
    expect(samples[samples.length - 1].height).toBeCloseTo(1.4, 6);
  });

  it('leaves one with no room for a slope a car can take, which ends under the ramp', () => {
    expect(join(5, [side(20)]).side).toBeUndefined();
  });

  it('leaves a street under a tagged bridge, a path, one that stops short, and a ramp at its height', () => {
    expect(join(1.4, [side()], 'bridge').side).toBeUndefined();
    expect(join(1.4, [side(60, { kind: 'path' })]).side).toBeUndefined();
    expect(join(1.4, [road('side', [{ x: 3, z: 60 }, { x: 3, z: 4 }])]).side).toBeUndefined();
    expect(join(0.05, [side()]).side).toBeUndefined();
  });
});
