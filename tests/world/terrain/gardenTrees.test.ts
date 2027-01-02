import { afterEach, describe, expect, it } from 'vitest';
import { setWorldRegion } from '@/world/region';
import { gardenTrees } from '@/world/terrain/gardenTrees';
import type { TreePlacement } from '@/world/terrain/vegetation';
import type { WorldBuilding, WorldRoad } from '@/world/types';

const box = (id: string, x: number, z: number, size: number, height = 6): WorldBuilding => ({
  id, height, properties: {},
  rings: [[{ x, z }, { x: x + size, z }, { x: x + size, z: z + size }, { x, z: z + size }]],
});
/** Houses 10 m across, `pitch` apart. */
const suburb = (pitch: number, size = 10, height = 6): WorldBuilding[] =>
  Array.from({ length: 100 }, (_, i) => box(`house-${i}`, (i % 10) * pitch, Math.floor(i / 10) * pitch, size, height));

const plant = (buildings: WorldBuilding[], { limit = 5_000, paved = [] as WorldRoad[], trees = [] as TreePlacement[], radius = 3_000 } = {}) => {
  const job = gardenTrees(buildings, {
    limit, groundHeight: () => 3, focus: { x: 150, z: 150, radius }, paved, water: [], trees,
  });
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
};
const apart = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

afterEach(() => setWorldRegion('nordic'));

describe('gardenTrees', () => {
  it('plants a few trees round most houses, off the walls and off each other', () => {
    const houses = suburb(30);
    const trees = plant(houses);
    expect(trees.length).toBeGreaterThan(100);
    expect(trees.length).toBeLessThan(600);
    for (const tree of trees) {
      expect(tree.y).toBe(3);
      for (const { rings: [[corner]] } of houses) {
        const inX = tree.x > corner.x - 2 && tree.x < corner.x + 12;
        const inZ = tree.z > corner.z - 2 && tree.z < corner.z + 12;
        expect(inX && inZ && (Math.abs(tree.x - corner.x - 5) < 7 && Math.abs(tree.z - corner.z - 5) < 5)).toBe(false);
      }
      for (const other of trees) if (other !== tree) expect(apart(tree, other)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('plants the same garden whatever the house is called and whichever comes first', () => {
    const renamed = suburb(40).map((house, i) => ({ ...house, id: `other-${i}` }));
    const at = (trees: TreePlacement[]) => trees.map(({ x, z }) => `${x.toFixed(2)},${z.toFixed(2)}`).sort();
    expect(at(plant(renamed.reverse()))).toEqual(at(plant(suburb(40))));
  });

  it('leaves blocks, towers, sheds and terraces without', () => {
    expect(plant(suburb(40, 22))).toEqual([]);
    expect(plant(suburb(30, 10, 18))).toEqual([]);
    expect(plant(suburb(30, 5))).toEqual([]);
    expect(plant([...suburb(12)]).filter(({ x, z }) => x > 0 && x < 118 && z > 0 && z < 118)).toEqual([]);
  });

  it('keeps off roads, standing trees and ground out of reach, and within its limit', () => {
    const road: WorldRoad = { id: 'road', kind: 'street', width: 8, points: [{ x: -50, z: 20 }, { x: 400, z: 20 }] };
    for (const { z } of plant(suburb(30), { paved: [road] })) expect(Math.abs(z - 20)).toBeGreaterThan(5);
    const first = plant(suburb(30));
    for (const tree of plant(suburb(30), { trees: first })) {
      for (const standing of first) expect(apart(tree, standing)).toBeGreaterThanOrEqual(4.5);
    }
    expect(plant(suburb(30), { radius: 1 }).length).toBeLessThan(10);
    expect(plant(suburb(30), { limit: 7 })).toHaveLength(7);
  });

  it('plants less in a desert than in an American suburb', () => {
    setWorldRegion('desert');
    const dry = plant(suburb(30)).length;
    setWorldRegion('northAmerica');
    expect(plant(suburb(30)).length).toBeGreaterThan(dry * 2);
  });
});
