import { afterEach, describe, expect, it } from 'vitest';
import { setWorldRegion } from '@/world/region';
import { streetTrees } from '@/world/terrain/streetTrees';
import type { WorldBuilding, WorldRoad } from '@/world/types';

const roads = Array.from({ length: 30 }, (_, i): WorldRoad => ({
  id: `road-${i}`, kind: 'secondary', width: 8, points: [{ x: 0, z: i * 60 }, { x: 200, z: i * 60 }],
}));
const houses = (gap: number): WorldBuilding[] => roads.map((_, i) => ({
  id: `house-${i}`, height: 15, properties: {},
  rings: [[{ x: 0, z: i * 60 + 4 + gap }, { x: 200, z: i * 60 + 4 + gap }, { x: 200, z: i * 60 + 25 }, { x: 0, z: i * 60 + 25 }]],
}));
const plant = (buildings: WorldBuilding[], limit = 5_000) => {
  const job = streetTrees(roads, {
    limit, groundHeight: () => 3, focus: { x: 100, z: 900, radius: 3_000 }, buildings, paved: roads, water: [],
  });
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
};

afterEach(() => setWorldRegion('nordic'));

describe('streetTrees', () => {
  it('plants none at home', () => expect(plant(houses(5))).toEqual([]));

  it('lines some streets, behind the kerb and on the built side only', () => {
    setWorldRegion('paris');
    const trees = plant(houses(5));
    expect(trees.length).toBeGreaterThan(50);
    const lined = new Set(trees.map(({ z }) => Math.round(z / 60)));
    expect(lined.size).toBeLessThan(roads.length);
    for (const { z, y } of trees) {
      expect(z - Math.round(z / 60) * 60).toBeCloseTo(4.9);
      expect(y).toBe(3);
    }
  });

  it('plants none where the pavement has no room, and no more than it may', () => {
    setWorldRegion('paris');
    expect(plant(houses(2))).toEqual([]);
    expect(plant(houses(5), 7)).toHaveLength(7);
  });
});
