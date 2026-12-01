import { describe, expect, it } from 'vitest';
import { forEachBuildingNear, isInAnyWater, isPavementClear, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import type { WorldArea, WorldBuilding, WorldRoad } from '@/world/types';

describe('isPointOnAnyRoad', () => {
  it('rejects a point within a road\'s paved half-width plus margin', () => {
    const road: WorldRoad = { id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    expect(isPointOnAnyRoad(50, 3, [road], 0)).toBe(true);
    expect(isPointOnAnyRoad(50, 10, [road], 0)).toBe(false);
  });
});

describe('isPavementClear', () => {
  const road: WorldRoad = { id: 'a', kind: 'residential', width: 8, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
  const building: WorldBuilding = {
    id: 'b', height: 6, properties: {},
    rings: [[{ x: 20, z: 20 }, { x: 30, z: 20 }, { x: 30, z: 30 }, { x: 20, z: 30 }]],
  };

  it('is clear when off the road and outside every building', () => {
    expect(isPavementClear(50, 10, [road], 0)).toBe(true);
  });

  it('rejects a point on the road', () => {
    expect(isPavementClear(50, 3, [road], 0)).toBe(false);
  });

  it('rejects a point inside a building footprint', () => {
    expect(isPavementClear(25, 25, [road], 0, [building])).toBe(false);
    // Same point is fine when no buildings are passed at all.
    expect(isPavementClear(25, 25, [road], 0)).toBe(true);
  });
});

describe('isInAnyWater', () => {
  const lake: WorldArea = {
    id: 'lake', kind: 'water',
    rings: [
      [{ x: 0, z: 0 }, { x: 100, z: 0 }, { x: 100, z: 100 }, { x: 0, z: 100 }],
      // An island, mapped as a hole in the lake.
      [{ x: 40, z: 40 }, { x: 60, z: 40 }, { x: 60, z: 60 }, { x: 40, z: 60 }],
    ],
  };

  it('finds open water, and treats an island mapped as a hole as dry land', () => {
    expect(isInAnyWater(20, 20, [lake])).toBe(true);
    expect(isInAnyWater(50, 50, [lake])).toBe(false);
    expect(isInAnyWater(150, 20, [lake])).toBe(false);
  });

  it('tests a lake too large to file only where its own box reaches', () => {
    // An L of sea four kilometres on a side: far more cells than the grid files one item
    // under, so it is checked against every query, and the box is what turns it away.
    const sea: WorldArea = {
      id: 'sea', kind: 'water',
      rings: [[{ x: 0, z: 0 }, { x: 4_000, z: 0 }, { x: 4_000, z: 1_000 }, { x: 1_000, z: 1_000 }, { x: 1_000, z: 4_000 }, { x: 0, z: 4_000 }]],
    };
    expect(isInAnyWater(3_000, 500, [sea, lake])).toBe(true);
    expect(isInAnyWater(500, 3_000, [sea, lake])).toBe(true);
    // Inside the L's box, in the corner the L leaves dry.
    expect(isInAnyWater(3_000, 3_000, [sea, lake])).toBe(false);
    expect(isInAnyWater(-200, 20, [sea, lake])).toBe(false);
    // The pond inside the sea's box is still found, island and all.
    const pond: WorldArea = { ...lake, id: 'pond', rings: lake.rings.map((ring) => ring.map(({ x, z }) => ({ x: x + 2_000, z: z + 2_000 }))) };
    expect(isInAnyWater(2_020, 2_020, [sea, pond])).toBe(true);
    expect(isInAnyWater(2_050, 2_050, [sea, pond])).toBe(false);
  });

  it('answers with no water at all, and far outside the water it was given', () => {
    expect(isInAnyWater(20, 20, [])).toBe(false);
    // Beyond the grid's own extent on every side: the query must clamp rather than wrap
    // onto a cell on the far side of the world.
    for (const [x, z] of [[-5_000, 20], [5_000, 20], [20, -5_000], [20, 5_000]]) {
      expect(isInAnyWater(x, z, [lake])).toBe(false);
    }
  });
});

describe('forEachBuildingNear', () => {
  const square = (id: string, x: number, z: number, size = 10): WorldBuilding => ({
    id, height: 8, properties: {},
    rings: [[{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }]],
  });

  it('visits the buildings whose footprint reaches into the box, and not distant ones', () => {
    const buildings = [square('near', 0, 0), square('far', 500, 500), square('wide', -200, -10, 230)];
    const seen = new Set<string>();
    forEachBuildingNear({ minX: 5, maxX: 15, minZ: 5, maxZ: 15 }, buildings, (building) => seen.add(building.id));
    expect(seen.has('near')).toBe(true);
    // Its centre is well over 100m away, but its footprint covers the box.
    expect(seen.has('wide')).toBe(true);
    expect(seen.has('far')).toBe(false);
  });

  it('visits nothing when there are no buildings', () => {
    let visits = 0;
    forEachBuildingNear({ minX: 0, maxX: 10, minZ: 0, maxZ: 10 }, [], () => { visits += 1; });
    expect(visits).toBe(0);
  });
});
