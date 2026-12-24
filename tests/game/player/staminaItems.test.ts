import { describe, expect, it } from 'vitest';
import {
  ITEM_CAPACITY, ITEM_CELL_CHANCE, ITEM_CELL_MARGIN, ITEM_CELL_METERS, ITEM_COLLECT_RADIUS, ITEM_HOVER, ITEM_REACH_CELLS,
  itemCandidate, itemCell, itemCellKey, itemInReach, placeItemsAround, roofsForItems,
  type ItemPlacementQuery, type PlacedItem,
} from '@/game/player/staminaItems';
import type { WorldBuilding } from '@/world/types';

const openGround: ItemPlacementQuery = {
  isWater: () => false,
  roofsAt: (points) => points.map(() => null),
  groundAt: () => 0,
};

const square = (cx: number, cz: number, half: number, height: number, id = 'b'): WorldBuilding => ({
  id, height, properties: {},
  rings: [[
    { x: cx - half, z: cz - half }, { x: cx + half, z: cz - half },
    { x: cx + half, z: cz + half }, { x: cx - half, z: cz + half },
  ]],
});

/** A square with four items round it, where most have none: they are that rare. */
const X = 136;
const Z = -43;

describe('stamina item placement', () => {
  it('keys every square with its own integer, negative squares included', () => {
    const seen = new Map<number, string>();
    for (let x = -60; x <= 60; x += 1) {
      for (let z = -60; z <= 60; z += 1) {
        const key = itemCellKey(x, z);
        expect(Number.isSafeInteger(key)).toBe(true);
        expect(seen.get(key), `${x},${z}`).toBeUndefined();
        seen.set(key, `${x},${z}`);
      }
    }
    // The pairs a row-major key would fold onto each other at the edge of an extent.
    expect(itemCellKey(-1, 0)).not.toBe(itemCellKey(0, -1));
    expect(itemCellKey(-1, 1)).not.toBe(itemCellKey(120, 0));
    expect(itemCellKey(-(2 ** 24), 2 ** 24)).not.toBe(itemCellKey(2 ** 24, -(2 ** 24)));
  });

  it('draws the same place for the same square every time, inside the square\'s margin', () => {
    let offered = 0;
    for (let x = -50; x < 50; x += 1) {
      for (let z = -50; z < 50; z += 1) {
        const a = itemCandidate(x, z);
        expect(itemCandidate(x, z)).toEqual(a);
        if (!a) continue;
        offered += 1;
        expect(itemCell(a.x)).toBe(x);
        expect(itemCell(a.z)).toBe(z);
        expect(a.x - x * ITEM_CELL_METERS).toBeGreaterThanOrEqual(ITEM_CELL_MARGIN);
        expect((x + 1) * ITEM_CELL_METERS - a.x).toBeGreaterThanOrEqual(ITEM_CELL_MARGIN);
      }
    }
    // About the chance's share of 10 000 squares hold one.
    expect(offered / 10_000).toBeGreaterThan(ITEM_CELL_CHANCE * 0.6);
    expect(offered / 10_000).toBeLessThan(ITEM_CELL_CHANCE * 1.4);
  });

  it('is extremely rare: a couple to a square kilometre', () => {
    const perSquareKilometre = ITEM_CELL_CHANCE * (1000 / ITEM_CELL_METERS) ** 2;
    expect(perSquareKilometre).toBeGreaterThan(0.5);
    expect(perSquareKilometre).toBeLessThan(3);
  });

  it('places the same items around a square whichever way the player arrived', () => {
    const fromWest = placeItemsAround(X, Z, new Set(), openGround);
    const fromEast = placeItemsAround(X, Z, new Set(), openGround);
    expect(fromWest).toEqual(fromEast);
    expect(fromWest.length).toBeGreaterThan(0);
    expect(fromWest.length).toBeLessThanOrEqual(ITEM_CAPACITY);
    // The squares overlapping two neighbouring patches agree on what is in them.
    const shifted = placeItemsAround(X + 1, Z, new Set(), openGround);
    const shared = fromWest.filter((item) => itemCell(item.x) >= X + 1 - ITEM_REACH_CELLS);
    for (const item of shared) expect(shifted).toContainEqual(item);
  });

  it('never puts an item in water', () => {
    const all = placeItemsAround(X, Z, new Set(), openGround);
    const wet = new Set(all.slice(0, 3).map((item) => `${item.x},${item.z}`));
    const dry = placeItemsAround(X, Z, new Set(), { ...openGround, isWater: (x, z) => wet.has(`${x},${z}`) });
    expect(dry).toHaveLength(all.length - 3);
    for (const item of dry) expect(wet.has(`${item.x},${item.z}`)).toBe(false);
  });

  it('leaves out what has been collected', () => {
    const all = placeItemsAround(X, Z, new Set(), openGround);
    const left = placeItemsAround(X, Z, new Set([all[0].key]), openGround);
    expect(left).toHaveLength(all.length - 1);
    expect(left.map((item) => item.key)).not.toContain(all[0].key);
  });

  it('puts an item that falls inside a building on its roof, at the collider\'s height', () => {
    const items = placeItemsAround(X, Z, new Set(), openGround);
    const target = items[0];
    const buildings = [square(target.x, target.z, 4, 12, 'tower'), square(target.x + 300, target.z, 4, 3, 'far')];
    const placed = placeItemsAround(X, Z, new Set(), {
      ...openGround,
      roofsAt: (points) => roofsForItems(points, buildings, []),
    });
    const onRoof = placed.find((item) => item.key === target.key)!;
    expect(onRoof).toMatchObject({ onRoof: true, y: 12 });
    expect(placed.filter((item) => item.onRoof)).toHaveLength(1);
  });

  it('leaves out an item over a roof nothing can stand on, and one in a courtyard stays on the ground', () => {
    const point = { x: 10, z: 10 };
    // An L's collider is solid now, all of it: its roof is somewhere to stand.
    const lShape: WorldBuilding = {
      id: 'l', height: 9, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 30, z: 0 }, { x: 30, z: 6 }, { x: 6, z: 6 }, { x: 6, z: 30 }, { x: 0, z: 30 }]],
    };
    expect(roofsForItems([{ x: 3, z: 20 }], [lShape], [])).toEqual([9]);
    // The point of a sharp corner, where the walls are cut back, is not.
    const wedge: WorldBuilding = {
      id: 'wedge', height: 9, properties: {},
      rings: [[{ x: 0, z: 0 }, { x: 40, z: 0 }, { x: 40, z: 8 }]],
    };
    expect(roofsForItems([{ x: 1, z: 0.1 }, { x: 30, z: 3 }], [wedge], [])).toEqual(['unreachable', 9]);
    const courtyard: WorldBuilding = {
      ...square(10, 10, 15, 9, 'block'),
      rings: [square(10, 10, 15, 9).rings[0], square(10, 10, 5, 9).rings[0]],
    };
    expect(roofsForItems([point], [courtyard], [])).toEqual([null]);
  });

  it('picks up an item within reach of the body\'s centre, in three dimensions', () => {
    const items: PlacedItem[] = [{ key: 1, x: 0, y: 10, z: 0, onRoof: true }];
    expect(itemInReach(items, 0.5, 10 + ITEM_HOVER, 0)).toBe(0);
    expect(itemInReach(items, ITEM_COLLECT_RADIUS + 0.1, 10 + ITEM_HOVER, 0)).toBe(-1);
    // Standing in the street under it does not reach it.
    expect(itemInReach(items, 0, 0.85, 0)).toBe(-1);
  });
});
