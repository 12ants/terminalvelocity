import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { CROSSING_KERB_INSET, CROSSING_WIDTH, planRoadCrossings, type RoadCrossingContext } from '@/world/roads/roadCrossings';
import { refugesOf } from '@/world/roads/crossingIslands';
import { ROAD_LANES, ZEBRA_GAP, ZEBRA_STRIPE } from '@/world/roads/roadStyle';
import type { WorldRoad } from '@/world/types';

const road = (id: string, kind: string, width: number, points: Array<[number, number]>, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind, width, points: points.map(([x, z]) => ({ x, z })), ...extra,
});

const context = (overrides: Partial<RoadCrossingContext> = {}): RoadCrossingContext => ({
  flatAt: () => true,
  drawnOnGround: () => true,
  baseElevation: () => 0.04,
  surfaceAt: (_x, _z, base) => base,
  groundBreaks: () => {},
  focus: { x: 0, z: 0, radius: 1_000 },
  ...overrides,
});

/** Whether a plate's triangles cover (x, z), seen from above. */
function covers(geometry: THREE.BufferGeometry, x: number, z: number): boolean {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex()!;
  for (let at = 0; at < index.count; at += 3) {
    const [a, b, c] = [index.getX(at), index.getX(at + 1), index.getX(at + 2)];
    const ax = position.getX(a); const az = position.getZ(a);
    const bx = position.getX(b); const bz = position.getZ(b);
    const cx = position.getX(c); const cz = position.getZ(c);
    const d1 = (x - bx) * (az - bz) - (ax - bx) * (z - bz);
    const d2 = (x - cx) * (bz - cz) - (bx - cx) * (z - cz);
    const d3 = (x - ax) * (cz - az) - (cx - ax) * (z - az);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
  }
  return false;
}

describe('planRoadCrossings', () => {
  // A 9m secondary street along x, and a footway crossing it square at x=10.
  const street = road('street', 'secondary', 9, [[-60, 0], [60, 0]]);
  const footway = road('footway', 'path', 2, [[10, -20], [10, 20]]);

  it('stands a refuge island on the centreline of the crossing', () => {
    const [crossing] = planRoadCrossings([street, footway], context());
    expect(crossing.island).not.toBeNull();
    expect(crossing.island!.road).toBe(street);
    expect([crossing.island!.x, crossing.island!.z]).toEqual([10, 0]);
    expect(Math.abs(crossing.island!.dirX)).toBeCloseTo(1);
  });

  it('stands one island in the median of a divided road, halfway across both carriageways', () => {
    // The two one-way carriageways of a divided road, 11m apart, and a footway across both.
    const eastbound = road('eastbound', 'secondary', 8, [[-60, 0], [60, 0]], { oneway: 1 });
    const westbound = road('westbound', 'secondary', 8, [[60, 11], [-60, 11]], { oneway: 1 });
    const walk = road('walk', 'path', 2, [[10, -20], [10, 30]]);
    const crossings = planRoadCrossings([eastbound, westbound, walk], context());
    expect(crossings).toHaveLength(2);
    const islands = refugesOf(crossings).map(({ island }) => island);
    expect(islands).toHaveLength(1);
    expect(islands[0].x).toBeCloseTo(10);
    expect(islands[0].z).toBeCloseTo(5.5);
    expect(Math.abs(islands[0].dirX)).toBeCloseTo(1);
  });

  it('finds the median of a divided road whose drawn carriageways overlap', () => {
    // Centrelines 7m apart, each 8.4m wide: the map's default widths overlap.
    const eastbound = road('eastbound', 'secondary', 8.4, [[-60, 0], [60, 0]], { oneway: 1 });
    const westbound = road('westbound', 'secondary', 8.4, [[60, 7], [-60, 7]], { oneway: 1 });
    const walk = road('walk', 'path', 2, [[10, -20], [10, 30]]);
    const crossings = planRoadCrossings([eastbound, westbound, walk], context());
    const refuges = refugesOf(crossings);
    expect(refuges.map(({ island }) => [island.x, island.z])).toEqual([[10, 3.5]]);
    // Neither carriageway's stripes run on under the island, over the other's.
    for (const { geometry } of crossings) expect(covers(geometry, 10, 3.5)).toBe(false);
    expect(crossings.some(({ geometry }) => covers(geometry, 10, 0))).toBe(true);
    expect(crossings.some(({ geometry }) => covers(geometry, 10, 7))).toBe(true);
  });

  it('crosses the street where an undrawn footway does', () => {
    expect(planRoadCrossings([street], context())).toHaveLength(0);
    expect(planRoadCrossings([street], context(), [road('footway', 'footway', 2, [[10, -20], [10, 20]])])).toHaveLength(1);
  });

  it('leaves a one-way street with no carriageway beside it without an island', () => {
    const oneway = road('oneway', 'secondary', 9, [[-60, 0], [60, 0]], { oneway: 1 });
    const [crossing] = planRoadCrossings([oneway, footway], context());
    expect(crossing.island).toBeNull();
  });

  it('stripes a street across where a footway crosses it, kerb to kerb', () => {
    // The street is drawn over the path: the pavement stopped at one kerb and started
    // again at the other with nothing between.
    const crossings = planRoadCrossings([street, footway], context());
    expect(crossings).toHaveLength(1);
    const [crossing] = crossings;
    expect(crossing.road).toBe(street);
    const { geometry } = crossing;
    // CROSSING_WIDTH along the street, centred on the footway...
    expect(covers(geometry, 10, 0)).toBe(true);
    expect(covers(geometry, 10 + CROSSING_WIDTH / 2 - 0.1, 0)).toBe(true);
    expect(covers(geometry, 10 + CROSSING_WIDTH / 2 + 0.1, 0)).toBe(false);
    // ...and across it to just inside each kerb.
    const reach = 4.5 - CROSSING_KERB_INSET;
    expect(covers(geometry, 10, reach - 0.05)).toBe(true);
    expect(covers(geometry, 10, -(reach - 0.05))).toBe(true);
    expect(covers(geometry, 10, reach + 0.05)).toBe(false);
    // Striped, along a coordinate that runs kerb to kerb, the stripes as far in from each.
    const paint = geometry.getAttribute('aRoadPaint');
    expect(paint.getX(0)).toBe(1);
    expect(paint.getY(0)).toBe(ROAD_LANES.crossing);
    const uv = geometry.getAttribute('aRoadUV');
    const alongs = Array.from({ length: uv.count }, (_v, index) => uv.getX(index));
    const from = Math.min(...alongs);
    const to = Math.max(...alongs);
    expect(to - from).toBeCloseTo(reach * 2, 5);
    const period = ZEBRA_STRIPE + ZEBRA_GAP;
    // The first stripe starts where the along coordinate passes 0; the last ends as far
    // from the far kerb.
    const lastEnd = Math.floor((to - ZEBRA_STRIPE) / period) * period + ZEBRA_STRIPE;
    expect(-from).toBeCloseTo(to - lastEnd, 5);
  });

  it('leaves a residential street, a service road, a slip road and a motorway unstriped', () => {
    for (const kind of ['minor', 'residential', 'service', 'motorway']) {
      expect(planRoadCrossings([{ ...street, kind }, footway], context())).toEqual([]);
    }
    expect(planRoadCrossings([{ ...street, ramp: true }, footway], context())).toEqual([]);
  });

  it('needs a crossing, not a footway drifting across a street at a shallow angle', () => {
    const shallow = road('shallow', 'path', 2, [[-20, -8], [20, 8]]);
    expect(planRoadCrossings([street, shallow], context())).toEqual([]);
    const sixtyish = road('steep', 'path', 2, [[0, -10], [10 / Math.tan((65 * Math.PI) / 180), 0], [20 / Math.tan((65 * Math.PI) / 180), 10]]);
    expect(planRoadCrossings([street, sixtyish], context())).toHaveLength(1);
  });

  it('crosses only where both stand on the ground', () => {
    expect(planRoadCrossings([street, footway], context({ flatAt: (candidate) => candidate !== street }))).toEqual([]);
    expect(planRoadCrossings([street, footway], context({ flatAt: (candidate) => candidate !== footway }))).toEqual([]);
    expect(planRoadCrossings([street, footway], context({ drawnOnGround: (candidate) => candidate !== street }))).toEqual([]);
    expect(planRoadCrossings([street, { ...footway, structure: 'bridge' }], context())).toEqual([]);
  });

  it('paints one crossing for two footways side by side, and two for two apart', () => {
    const cycleway = road('cycleway', 'path', 2, [[13, -20], [13, 20]]);
    expect(planRoadCrossings([street, footway, cycleway], context())).toHaveLength(1);
    const further = road('further', 'path', 2, [[30, -20], [30, 20]]);
    expect(planRoadCrossings([street, footway, further], context())).toHaveLength(2);
  });

  it('plans only within focus', () => {
    expect(planRoadCrossings([street, footway], context({ focus: { x: 2_000, z: 0, radius: 300 } }))).toEqual([]);
  });
});
