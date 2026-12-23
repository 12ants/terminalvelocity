import { describe, expect, it } from 'vitest';

import { easeToAnchors, layDeckFootwaysJob, roundEasing, type DeckFootwayRole } from '@/world/roads/deckFootways';
import type { RoadCrossing, RoadElevationProfile } from '@/world/roads/roadElevationProfile';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** A way through `line`, sampled every 5 m or so, over ground at 0. */
function way(
  roadId: string, line: LocalPoint[], width: number, structure: 'bridge' | 'ground',
  heightAt: (point: LocalPoint) => number, layer = structure === 'bridge' ? 1 : 0,
): RoadElevationProfile {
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
  return { roadId, structure, layer, width, unresolvedCrossings: [], samples };
}

function lay(list: RoadElevationProfile[], roles: Record<string, DeckFootwayRole> = {}, crossings: RoadCrossing[] = []) {
  const profiles = new Map(list.map((profile) => [profile.roadId, profile]));
  const roads: WorldRoad[] = list.map(({ roadId, width, samples }) => ({
    id: roadId, kind: 'footway', width, points: samples.map(({ point }) => point),
  }));
  const job = layDeckFootwaysJob(profiles, crossings, {
    snap: 0.75, roads, roleOf: (roadId) => roles[roadId] ?? (roadId.startsWith('street') ? 'street' : 'path'),
  });
  while (!job.next().done) { /* to completion */ }
  return (roadId: string, x: number, z?: number) => profiles.get(roadId)!.samples.reduce((best, sample) => {
    const off = ({ point }: typeof sample) => Math.hypot(point.x - x, point.z - (z ?? point.z));
    return off(sample) < off(best) ? sample : best;
  }).height;
}

const line = (from: number, to: number, z = 0): LocalPoint[] => [{ x: from, z }, { x: to, z }];

describe('layDeckFootwaysJob', () => {
  // Slussen: a bridge climbing from its foot, and its footway mapped as a bridge of its own
  // a kerb away, solved to a height of its own.
  const deck = ({ x }: LocalPoint) => 2 + x * 0.05;
  const street = () => way('street', line(0, 100), 8, 'bridge', deck);

  it('lays a footway at the height of the bridge it runs along', () => {
    const height = lay([street(), way('footway', line(0, 100, 6), 2, 'bridge', () => 7)]);
    for (let x = 0; x <= 100; x += 10) expect(height('footway', x)).toBeCloseTo(deck({ x, z: 0 }), 5);
    // The street never moves for it.
    for (let x = 0; x <= 100; x += 10) expect(height('street', x)).toBeCloseTo(deck({ x, z: 0 }), 9);
  });

  it('leaves a path well under or over the street alone, and one a road-width off', () => {
    const height = lay([
      street(),
      way('under', line(0, 100, 5), 2, 'ground', () => 0.4),
      way('beyond', line(0, 100, 14), 2, 'bridge', () => 7),
    ]);
    expect(height('under', 100)).toBe(0.4);
    expect(height('beyond', 50)).toBe(7);
  });

  it('brings the path the footway leads onto to where it now is, at a grade a path has', () => {
    const height = lay([
      street(),
      way('footway', line(0, 100, 6), 2, 'bridge', () => 7),
      way('onward', line(-120, 0, 6), 2, 'ground', () => 7),
    ]);
    expect(height('onward', 0)).toBeCloseTo(height('footway', 0), 5);
    for (let x = -115; x <= 0; x += 5) expect(Math.abs(height('onward', x) - height('onward', x - 5))).toBeLessThanOrEqual(0.12 * 5 + 1e-6);
    // And no further than it takes.
    expect(height('onward', -100)).toBe(7);
  });

  it('carries a crossing over the deck at the deck, not a little down in it', () => {
    const across = [{ x: 50, z: -30 }, { x: 50, z: 30 }];
    const height = lay([street(), way('crossing', across, 2, 'bridge', () => 4.1)]);
    expect(height('crossing', 50, 0)).toBeCloseTo(4.5, 5);
    expect(height('crossing', 50, -30)).toBe(4.1);
  });

  it('carries a crossing at the deck on over the pavement it ends on', () => {
    const height = lay([
      street(),
      way('crossing', [{ x: 50, z: -10 }, { x: 50, z: 5 }], 2, 'bridge', ({ z }) => (z > 4 ? 4.1 : 4.4)),
    ]);
    expect(height('crossing', 50, 5)).toBeCloseTo(4.5, 5);
  });

  it('stays with the street to the end of the footway where the street bends off', () => {
    const bent = way('street', [{ x: -20, z: -14 }, { x: 0, z: 0 }, { x: 100, z: 0 }], 8, 'bridge', () => 3);
    const height = lay([bent, way('footway', line(-6, 100, 5.5), 2, 'bridge', () => 3.8)]);
    expect(height('footway', -6)).toBeCloseTo(3, 5);
  });
});

describe('easeToAnchors', () => {
  const along = [0, 10, 20, 30, 40];
  const floors = along.map(() => -Infinity);

  it('keeps each height as near its own as the grade from the anchors allows', () => {
    expect(easeToAnchors(along, [5, 5, 5, 5, 5], new Map([[0, 2]]), 0.1, floors)).toEqual([2, 3, 4, 5, 5]);
  });

  it('runs straight between two anchors too near each other for the grade', () => {
    expect(easeToAnchors(along, [0, 0, 0, 0, 0], new Map([[0, 0], [4, 8]]), 0.1, floors)).toEqual([0, 2, 4, 6, 8]);
  });

  it('stays over its floor', () => {
    expect(easeToAnchors(along, [5, 5, 5, 5, 5], new Map([[0, 2]]), 0.1, along.map(() => 3.5))[2]).toBe(4);
    expect(easeToAnchors(along, [1, 1, 1, 1, 1], new Map([[0, 2]]), 0.1, along.map(() => 1.5))[4]).toBe(1.5);
  });
});

describe('roundEasing', () => {
  const along = Array.from({ length: 41 }, (_, index) => index);
  const vee = along.map((at) => Math.abs(at - 20) * 0.12);

  it('rounds a V to less than it was, and leaves what is held', () => {
    const open = roundEasing(along, vee, new Set(), () => true, along.map(() => -Infinity));
    expect(open[20]).toBeGreaterThan(0.4);
    const steepest = (heights: number[]) => Math.max(...heights.slice(1).map((height, index) => Math.abs(height - heights[index])));
    expect(steepest(open)).toBeLessThanOrEqual(0.12 + 1e-9);
    const held = roundEasing(along, vee, new Set([20]), () => true, along.map(() => -Infinity));
    expect(held[20]).toBe(vee[20]);
    expect(held[0]).toBeCloseTo(vee[0], 9);
  });

  it('leaves a path alone where nothing was eased', () => {
    expect(roundEasing(along, vee, new Set(), () => false, along.map(() => -Infinity))).toEqual(vee);
  });
});
