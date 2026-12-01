import { describe, expect, it } from 'vitest';

import { sharedWalls, type PartyWallEdge } from '@/world/buildings/partyWalls';
import { buildFacadeRecord } from '@/world/buildings/facadeRecords';
import type { LocalPoint, WorldBuilding } from '@/world/types';

function box(id: string, minX: number, minZ: number, maxX: number, maxZ: number, height = 12): WorldBuilding {
  return {
    id,
    height,
    properties: { building: 'apartments' },
    rings: [[
      { x: minX, z: minZ },
      { x: maxX, z: minZ },
      { x: maxX, z: maxZ },
      { x: minX, z: maxZ },
    ]],
  };
}

/** The four edges of an axis-aligned box, each with its outward normal. */
function boxEdges(minX: number, minZ: number, maxX: number, maxZ: number): PartyWallEdge[] {
  const edge = (start: LocalPoint, end: LocalPoint, outwardX: number, outwardZ: number) => ({ start, end, outwardX, outwardZ });
  return [
    edge({ x: minX, z: minZ }, { x: minX, z: maxZ }, -1, 0),
    edge({ x: minX, z: maxZ }, { x: maxX, z: maxZ }, 0, 1),
    edge({ x: maxX, z: maxZ }, { x: maxX, z: minZ }, 1, 0),
    edge({ x: maxX, z: minZ }, { x: minX, z: minZ }, 0, -1),
  ];
}

describe('sharedWalls', () => {
  it('finds the wall a terrace neighbour stands against, and only that one', () => {
    const house = box('house', 0, 0, 10, 8);
    const neighbour = box('neighbour', 10, 0, 20, 8);
    expect(sharedWalls(boxEdges(0, 0, 10, 8), house, [house, neighbour])).toEqual([false, false, true, false]);
  });

  it('leaves a wall in view when the neighbour covers only a little of it', () => {
    const block = box('block', 0, 0, 30, 10);
    // Abuts the long south wall for 6m of its 30.
    const kiosk = box('kiosk', 2, -4, 8, 0, 3);
    expect(sharedWalls(boxEdges(0, 0, 30, 10), block, [block, kiosk])).toEqual([false, false, false, false]);
  });

  it('does not take an overlapping or duplicate footprint for a neighbour', () => {
    const house = box('house', 0, 0, 10, 8);
    const duplicate = box('duplicate', 0, 0, 10, 8);
    const hull = box('hull', -5, -5, 15, 13);
    expect(sharedWalls(boxEdges(0, 0, 10, 8), house, [house, duplicate, hull])).toEqual([false, false, false, false]);
  });

  it('keeps a wall across a passage in view', () => {
    const house = box('house', 0, 0, 10, 8);
    const across = box('across', 11.5, 0, 20, 8);
    expect(sharedWalls(boxEdges(0, 0, 10, 8), house, [house, across])).toEqual([false, false, false, false]);
  });
});

describe('party walls in facade records', () => {
  const water: never[] = [];

  it('blanks a party wall and never puts the door in it', () => {
    // Long walls east-west; the widest wall a fallback door would take is shared.
    const house = box('terrace-a', 0, 0, 8, 14);
    const neighbour = box('terrace-b', 8, 0, 16, 14);
    const record = buildFacadeRecord(house, { buildings: [house, neighbour], water });
    const shared = record?.walls.filter((wall) => wall.shared) ?? [];
    expect(shared).toHaveLength(1);
    expect(shared[0].outwardX).toBe(1);
    expect(shared[0].layout.columns).toBe(0);
    expect(shared[0].layout.rows).toBe(0);
    expect(shared[0].door).toBeUndefined();
    expect(shared[0].ornament?.shopfront).toBeUndefined();
    expect(record?.walls.some((wall) => wall.door && !wall.shared)).toBe(true);
    // The same wall without the neighbour carries windows and is where the door goes.
    const alone = buildFacadeRecord(house, { buildings: [house], water });
    const east = alone?.walls.find((wall) => wall.outwardX === 1);
    expect(east?.shared).toBeUndefined();
    expect(east?.layout.columns).toBeGreaterThan(0);
  });

  it('maps an entrance node on a party wall to the nearest wall in view instead', () => {
    // On the shared wall, 1.5m from the street wall: within an entrance's 2m reach of both.
    const house = { ...box('terrace-a', 0, 0, 8, 14), entrances: [{ point: { x: 8, z: 1.5 }, tags: {} }] };
    const neighbour = box('terrace-b', 8, 0, 16, 14);
    const record = buildFacadeRecord(house, { buildings: [house, neighbour], water });
    const doorWall = record?.walls.find((wall) => wall.door);
    expect(doorWall?.shared).toBeUndefined();
    expect(doorWall?.outwardZ).toBe(-1);
  });
});
