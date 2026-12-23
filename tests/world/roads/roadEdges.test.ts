import { describe, expect, it } from 'vitest';

import { roadEdgesJob, type EdgeRun, type RoadEdgeSource } from '@/world/roads/roadEdges';
import type { LocalPoint } from '@/world/types';

const rectangle = (minX: number, minZ: number, maxX: number, maxZ: number): LocalPoint[] => [
  { x: minX, z: minZ }, { x: maxX, z: minZ }, { x: maxX, z: maxZ }, { x: minX, z: maxZ },
];
const box = { minX: 0, minZ: 0, maxX: 128, maxZ: 128 };
const edgesOf = (source: Partial<RoadEdgeSource>, onRoad: (x: number, z: number) => boolean = () => false): EdgeRun[] => {
  const job = roadEdgesJob({ tiles: [], ways: [], areas: [], ...source }, onRoad);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};
const way = (z: number, pavement: number) => ({
  points: [{ x: 0, z }, { x: 128, z }], halfWidth: 3, layer: 'carriageway' as const, pavement,
});

describe('roadEdgesJob', () => {
  it('lines both sides of a road through a tile, out of the road, and leaves its seams alone', () => {
    const runs = edgesOf({ tiles: [{ box, carriageway: [{ outer: rectangle(0, 47, 128, 53), holes: [] }] }], ways: [way(50, 0)] });
    expect(runs.map(({ kind }) => kind)).toEqual(['verge', 'verge']);
    for (const { points } of runs) {
      expect(new Set(points.map(({ z }) => z)).size).toBe(1);
      // The outside on the right hand going along, or the strip laid from it faces down.
      const [a, b] = points;
      expect((b.x - a.x) * a.outZ - (b.z - a.z) * a.outX).toBeGreaterThan(0);
      for (const { z, outX, outZ, strength } of points) {
        expect(outX).toBeCloseTo(0, 6);
        expect(outZ).toBeCloseTo(z < 50 ? -1 : 1, 6);
        // Carried on by the next tile's, so whole to the seam.
        expect(strength).toBe(1);
      }
      const xs = points.map(({ x }) => x);
      expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 128]);
    }
  });

  it('leaves out the points of a curve that do not bend it', () => {
    const circle = Array.from({ length: 200 }, (_, index) => ({
      x: 64 + 20 * Math.cos((index / 100) * Math.PI), z: 64 + 20 * Math.sin((index / 100) * Math.PI),
    }));
    const [{ points }] = edgesOf({ tiles: [{ box, carriageway: [{ outer: circle, holes: [] }] }] });
    expect(points.length).toBeLessThan(70);
    // And is still the circle: no side cuts more than a few centimetres off it.
    for (let index = 0; index + 1 < points.length; index += 1) {
      const [a, b] = [points[index], points[index + 1]];
      expect(20 - Math.hypot((a.x + b.x) / 2 - 64, (a.z + b.z) / 2 - 64)).toBeLessThan(0.08);
    }
  });

  it('points the same way out whichever way the outline is wound, and into an island', () => {
    const outer = rectangle(20, 20, 100, 100);
    const island = rectangle(50, 50, 70, 70);
    for (const wound of [outer, [...outer].reverse()]) {
      for (const hole of [island, [...island].reverse()]) {
        const runs = edgesOf({ tiles: [{ box, carriageway: [{ outer: wound, holes: [hole] }] }] });
        expect(runs).toHaveLength(2);
        for (const { points } of runs) {
          for (const { x, z, outX, outZ } of points) {
            const px = x + outX * 0.5;
            const pz = z + outZ * 0.5;
            const inside = px > 20 && px < 100 && pz > 20 && pz < 100 && !(px > 50 && px < 70 && pz > 50 && pz < 70);
            expect(inside).toBe(false);
          }
        }
      }
    }
  });

  it('is a gutter along a pavement or a square, and a verge along open ground', () => {
    const tiles = [{ box, carriageway: [{ outer: rectangle(0, 47, 128, 53), holes: [] }] }];
    expect(new Set(edgesOf({ tiles, ways: [way(50, 5.8)] }).map(({ kind }) => kind))).toEqual(new Set(['gutter']));
    const square = edgesOf({ tiles, ways: [way(50, 0)], areas: [{ outer: rectangle(-10, 53, 140, 90), holes: [] }] });
    expect(square.map(({ kind, points }) => [kind, points[0].z]).sort()).toEqual([['gutter', 53], ['verge', 47]]);
  });

  it('stops, dying away, where the road goes on in another', () => {
    const runs = edgesOf({ tiles: [{ box, carriageway: [{ outer: rectangle(20, 47, 60, 53), holes: [] }] }] }, (x) => x > 60);
    expect(runs).toHaveLength(1);
    const [{ points }] = runs;
    expect(points[0].strength).toBe(0);
    expect(points[points.length - 1].strength).toBe(0);
    expect(points.slice(1, -1).every(({ strength }) => strength === 1)).toBe(true);
    // Nothing across the road's mouth at x = 60.
    for (let index = 1; index < points.length; index += 1) {
      expect(points[index].x === 60 && points[index - 1].x === 60).toBe(false);
    }
  });
});
