import { describe, expect, it } from 'vitest';

import { planRoadMarkingsJob } from '@/world/roads/roadMarkings';
import { planRoadSurface, planTileSidewalk, pointInPolygons, type SurfaceWay } from '@/world/roads/roadSurface';
import { findRoundabouts, islandAreas, liesOnGround, onRing } from '@/world/roads/roundabouts';
import type { LocalPoint, WorldRoad } from '@/world/types';

const run = <T>(job: Generator<void, T, void>): T => {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};
const CENTRE = { x: 64, z: 64 };
const at = (radius: number, degrees: number): LocalPoint => ({
  x: CENTRE.x + radius * Math.cos((degrees * Math.PI) / 180), z: CENTRE.z + radius * Math.sin((degrees * Math.PI) / 180),
});
const arc = (radius: number, from: number, to: number) => Array.from({ length: Math.round((to - from) / 15) + 1 }, (_, step) => at(radius, from + step * 15));
const road = (id: string, points: LocalPoint[], width = 6): WorldRoad => ({ id, kind: 'secondary', width, points });
/** A ring in two pieces, the second running on out along an arm, and two arms more. */
const junction = (radius: number) => [
  road('ring-a', arc(radius, 0, 180)),
  road('ring-b', [...arc(radius, 180, 360), at(radius + 40, 0)]),
  road('north', [at(radius + 40, 90), at(radius, 90)]),
  road('west', [at(radius, 180), at(radius + 40, 180)]),
];

describe('roundabouts', () => {
  it('finds one cut into pieces, one of them with an arm on it, by its shape', () => {
    const [found, ...more] = findRoundabouts(junction(14));
    expect(more).toEqual([]);
    expect(found.centre.x).toBeCloseTo(CENTRE.x, 1);
    expect(found.centre.z).toBeCloseTo(CENTRE.z, 1);
    expect(found.radius).toBeCloseTo(14, 1);
    expect([...found.roads].map(({ id }) => id).sort()).toEqual(['ring-a', 'ring-b']);
    expect(onRing(found, at(14, 40))).toBe(true);
    expect(onRing(found, at(34, 0))).toBe(false);
  });

  it('takes no square block, no crescent and nothing over a hundred metres across for one', () => {
    const block = [[0, 0], [40, 0], [40, 40], [0, 40], [0, 0]].map(([x, z]) => ({ x, z }));
    expect(findRoundabouts([road('block', block)])).toEqual([]);
    expect(findRoundabouts([road('crescent', arc(20, 0, 270))])).toEqual([]);
    expect(findRoundabouts([road('huge', arc(80, 0, 360))])).toEqual([]);
  });

  it('plants the middle of its island inside a narrow apron, whatever its arms\' pavements', () => {
    const [found] = findRoundabouts(junction(14));
    const ways = junction(14).map(({ points }): SurfaceWay => ({ points, halfWidth: 3, layer: 'carriageway', pavement: 4.5 }));
    expect(liesOnGround(found, ways)).toBe(true);
    expect(liesOnGround(found, ways.slice(1))).toBe(false);
    const paved = (areas: Parameters<typeof planRoadSurface>[1], point: LocalPoint) => pointInPolygons(
      planTileSidewalk(planRoadSurface(ways, areas).tileAt(point.x, point.z)!), point.x, point.z);
    const areas = { areas: islandAreas(found) };
    expect(paved(areas, at(10.4, 40))).toBe(true);
    expect(paved(areas, at(8.5, 40))).toBe(false);
    expect(paved(areas, { ...CENTRE })).toBe(false);
    // The arms' own pavement reaches in there without it.
    expect(paved(undefined, at(8.5, 40))).toBe(true);
    // The outside keeps its own.
    expect(paved(areas, at(19, 45))).toBe(true);
  });

  it('paves a small island whole', () => {
    const areas = islandAreas(findRoundabouts(junction(6))[0]);
    expect(areas).toHaveLength(1);
    expect(areas[0].holes).toEqual([]);
  });

  it('has no line round its ring, and a give-way line across every arm', () => {
    const roads = junction(14);
    const count = (roundabouts = findRoundabouts(roads)) => {
      const paint = run(planRoadMarkingsJob(roads.map((each) => ({ road: each, profile: null })), { surfaceAt: () => 0, crossings: [], roundabouts })).ground!;
      const position = paint.getAttribute('position');
      const kind = paint.getAttribute('aRoadPaint');
      let ring = 0;
      const north = new Set<number>();
      for (let index = 0; index < position.count; index += 1) {
        if (kind.getX(index) === 0) continue;
        const point = { x: position.getX(index), z: position.getZ(index) };
        const off = Math.hypot(point.x - CENTRE.x, point.z - CENTRE.z);
        if (Math.abs(off - 14) < 1) ring += 1;
        // Across the arm, at the ring's edge.
        if (point.z > CENTRE.z && Math.abs(point.x - CENTRE.x) < 3 && off > 17 && off < 20) north.add(Math.round(point.x));
      }
      return { ring, north: north.size };
    };
    expect(count().ring).toBe(0);
    expect(count([]).ring).toBeGreaterThan(0);
    expect(count().north).toBeGreaterThan(count([]).north);
  });
});
