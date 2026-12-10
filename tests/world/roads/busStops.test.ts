import { describe, expect, it } from 'vitest';
import { BUS_STOP_SPACING, generateBusStops, SHELTER_DEPTH, SHELTER_WIDTH } from '@/world/roads/busStops';
import { pointInRing } from '@/world/geo';
import { PavementOccupancy } from '@/world/props/pavementOccupancy';
import type { TreePlacement } from '@/world/terrain/vegetation';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

const straight = (kind: string, length = 1000, width = 10): WorldRoad => ({
  id: `road:${kind}`, kind, width,
  points: [{ x: 0, z: 0 }, { x: length, z: 0 }],
});

describe('generateBusStops', () => {
  it('stands no shelter beside a stretch of road lifted off the ground', () => {
    // A ramp up to a bridge is not tagged as one: from 500m to 1000m along this way it is a
    // deck, and a shelter beside it stood at street level under the road it served.
    const road: WorldRoad = { id: 'ramp', kind: 'primary', width: 10, points: [{ x: 0, z: 0 }, { x: 0, z: 1500 }] };
    const everywhere = generateBusStops([road]);
    expect(everywhere.some((stop) => stop.z > 500 && stop.z < 1000)).toBe(true);
    const lifted = generateBusStops([road], [], [], (_road, along) => along > 500 && along < 1000);
    expect(lifted.length).toBeGreaterThan(0);
    expect(lifted.some((stop) => stop.z > 500 && stop.z < 1000)).toBe(false);
  });

  it('places shelters at a fixed spacing, offset half a spacing from the road start', () => {
    const stops = generateBusStops([straight('primary')]);
    expect(stops.length).toBeGreaterThan(1);
    for (const [index, stop] of stops.entries()) {
      expect(stop.x).toBeCloseTo(BUS_STOP_SPACING / 2 + index * BUS_STOP_SPACING);
    }
  });

  it('alternates sides of the centerline and clears the paved width', () => {
    const stops = generateBusStops([straight('secondary', 1000, 10)]);
    expect(Math.sign(stops[0].z)).not.toBe(Math.sign(stops[1].z));
    for (const stop of stops) expect(Math.abs(stop.z)).toBeGreaterThan(5);
  });

  it('faces each shelter across the road it serves', () => {
    const stops = generateBusStops([straight('primary')]);
    for (const stop of stops) {
      // Local +Z rotated by yaw is the direction the open side looks; it must point
      // back toward the centerline (z = 0), not away from it.
      const facingZ = Math.cos(stop.yaw);
      expect(Math.sign(facingZ)).toBe(-Math.sign(stop.z));
      // And along the road, not across it: the shelter's back is parallel to the kerb.
      expect(Math.sin(stop.yaw)).toBeCloseTo(0);
    }
  });

  it('skips road kinds a bus route does not run on', () => {
    for (const kind of ['footway', 'cycleway', 'motorway', 'trunk', 'service', 'residential']) {
      expect(generateBusStops([straight(kind)])).toHaveLength(0);
    }
  });

  it('skips roads too short to be a served route', () => {
    expect(generateBusStops([straight('primary', 80)])).toHaveLength(0);
  });

  it('rejects a placement that lands on another road', () => {
    const route = straight('primary', 1000, 10);
    const first = generateBusStops([route])[0];
    const crossing: WorldRoad = {
      id: 'crossing', kind: 'residential', width: 30,
      points: [{ x: first.x, z: -60 }, { x: first.x, z: 60 }],
    };
    const stops = generateBusStops([route, crossing]);
    expect(stops.some((stop) => stop.x === first.x && stop.z === first.z)).toBe(false);
  });

  it('rejects a placement whose footprint reaches into a building', () => {
    const route = straight('primary', 1000, 10);
    const first = generateBusStops([route])[0];
    const reaching: WorldBuilding = {
      id: 'blocker', height: 6, properties: {},
      rings: [[
        { x: first.x - 5, z: first.z - 5 }, { x: first.x + 5, z: first.z - 5 },
        { x: first.x + 5, z: first.z + 5 }, { x: first.x - 5, z: first.z + 5 },
      ]],
    };
    const stops = generateBusStops([route], [reaching]);
    expect(stops.some((stop) => stop.x === first.x && stop.z === first.z)).toBe(false);
    // Unaffected without the building, which is what confirms the rejection above is
    // actually caused by it rather than some other placement quirk.
    expect(generateBusStops([route]).some((stop) => stop.x === first.x && stop.z === first.z)).toBe(true);
  });

  it('carries spacing across a multi-segment road and is deterministic', () => {
    const road: WorldRoad = {
      id: 'bend', kind: 'tertiary', width: 8,
      points: [{ x: 0, z: 0 }, { x: 500, z: 0 }, { x: 500, z: 500 }],
    };
    const stops = generateBusStops([road]);
    expect(stops).toHaveLength(Math.floor((1000 - BUS_STOP_SPACING / 2) / BUS_STOP_SPACING) + 1);
    expect(generateBusStops([road])).toEqual(stops);
  });

  it('ignores degenerate roads', () => {
    expect(generateBusStops([{ id: 'a', kind: 'primary', width: 8, points: [{ x: 0, z: 0 }] }])).toHaveLength(0);
    expect(generateBusStops([{ id: 'b', kind: 'primary', width: 8, points: [] }])).toHaveLength(0);
  });

  /** Four shelter corners, from the placement's own yaw: local +X along the kerb, +Z
   * out of the open side. */
  const corners = (stop: { x: number; z: number; yaw: number }) => {
    const out = [];
    for (const along of [-1, 1]) {
      for (const across of [-1, 1]) {
        const lx = (along * SHELTER_WIDTH) / 2;
        const lz = (across * SHELTER_DEPTH) / 2;
        out.push({
          x: stop.x + lx * Math.cos(stop.yaw) + lz * Math.sin(stop.yaw),
          z: stop.z - lx * Math.sin(stop.yaw) + lz * Math.cos(stop.yaw),
        });
      }
    }
    return out;
  };

  it('plants no shelter in a lake that starts a metre past the kerb', () => {
    const route = straight('primary', 1000, 14);
    // The +z kerb is at z = 7; the lake starts at z = 8 and runs out of the fixture.
    const lake: WorldArea = {
      id: 'lake', kind: 'water',
      rings: [[{ x: -100, z: 8 }, { x: 1100, z: 8 }, { x: 1100, z: 300 }, { x: -100, z: 300 }]],
    };
    const dry = generateBusStops([route]);
    expect(dry.some((stop) => stop.z > 0)).toBe(true);
    const wet = generateBusStops([route], [], [lake]);
    expect(wet.length).toBeGreaterThan(0);
    for (const stop of wet) {
      expect(pointInRing(stop, lake.rings[0])).toBe(false);
      for (const corner of corners(stop)) expect(pointInRing(corner, lake.rings[0])).toBe(false);
    }
    expect(wet).toEqual(dry.filter((stop) => stop.z < 0));
  });

  it('rejects a shelter whose back dips into the water though its centre is dry', () => {
    const route = straight('primary', 1000, 10);
    const first = generateBusStops([route])[0];
    // Shoreline between the shelter's centre and its back wall.
    const shore = first.z > 0 ? first.z + 0.5 : first.z - 0.5;
    const lake: WorldArea = {
      id: 'lake', kind: 'water',
      rings: first.z > 0
        ? [[{ x: -100, z: shore }, { x: 1100, z: shore }, { x: 1100, z: 300 }, { x: -100, z: 300 }]]
        : [[{ x: -100, z: -300 }, { x: 1100, z: -300 }, { x: 1100, z: shore }, { x: -100, z: shore }]],
    };
    expect(pointInRing(first, lake.rings[0])).toBe(false);
    const stops = generateBusStops([route], [], [lake]);
    expect(stops.some((stop) => stop.x === first.x && stop.z === first.z)).toBe(false);
  });

  it('rejects a shelter whose end reaches into a building its centre is clear of', () => {
    const route = straight('primary', 1000, 10);
    const first = generateBusStops([route])[0];
    // A wall standing a metre and a half along the kerb from the centre: inside the 4m
    // shelter's end, nowhere near its middle.
    const corner: WorldBuilding = {
      id: 'corner', height: 8, properties: {},
      rings: [[
        { x: first.x + 1.5, z: first.z - 5 }, { x: first.x + 20, z: first.z - 5 },
        { x: first.x + 20, z: first.z + 5 }, { x: first.x + 1.5, z: first.z + 5 },
      ]],
    };
    const stops = generateBusStops([route], [corner]);
    expect(stops.some((stop) => stop.x === first.x && stop.z === first.z)).toBe(false);
  });

  it('puts no shelter beside a bridge or a tunnel', () => {
    for (const structure of ['bridge', 'tunnel'] as const) {
      expect(generateBusStops([{ ...straight('primary', 600), structure, layer: structure === 'bridge' ? 1 : -1 }]))
        .toHaveLength(0);
    }
    expect(generateBusStops([{ ...straight('primary', 600), structure: 'ground' }]).length).toBeGreaterThan(0);
  });

  describe('beside what already stands there', () => {
    // A primary road 10m wide: the first shelter is due BUS_STOP_SPACING / 2 in, 8.2m off the centreline.
    const firstX = BUS_STOP_SPACING / 2;
    const route = straight('primary', 1000, 10);
    const tree = (overrides: Partial<TreePlacement>): TreePlacement => ({
      x: firstX, z: 8.2, y: 0, kind: 'broadleaf', height: 12, radius: 3, yaw: 0, tint: 0, ...overrides,
    });
    const firstAmong = (...trees: TreePlacement[]) => {
      const occupancy = new PavementOccupancy();
      for (const placed of trees) occupancy.occupyTree(placed);
      return generateBusStops([route], [], [], undefined, occupancy)[0];
    };

    it('moves a shelter along the kerb off a street tree\'s trunk', () => {
      expect(generateBusStops([route])[0]).toMatchObject({ x: firstX, z: 8.2 });
      const moved = firstAmong(tree({}));
      expect(moved.x).toBeCloseTo(firstX + 4, 9);
      expect(moved.z).toBeCloseTo(8.2, 9);
    });

    it('keeps a shelter out of a spruce\'s skirt, and stands it under a tall lime', () => {
      // Both trees 3m behind the shelter: the spruce's cone comes down to 1.8m and reaches
      // 2.5m out, over the roof; the lime's crown starts at 6.4m.
      expect(firstAmong(tree({ kind: 'needleleaf', height: 10, radius: 2.5, z: 11.2 })).x).toBeCloseTo(firstX + 4, 9);
      expect(firstAmong(tree({ height: 14, radius: 3, z: 11.2 })).x).toBe(firstX);
    });

    it('adds its whole length to the occupancy it is handed', () => {
      const occupancy = new PavementOccupancy();
      const [first] = generateBusStops([route], [], [], undefined, occupancy);
      for (const along of [-1.9, 0, 1.9]) expect(occupancy.isClear(first.x + along, first.z, 0.05)).toBe(false);
      expect(occupancy.isClear(first.x + 3.5, first.z, 0.05)).toBe(true);
    });
  });
});
