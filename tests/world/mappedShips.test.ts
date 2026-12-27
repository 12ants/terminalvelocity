import { describe, expect, it } from 'vitest';
import { takeShips } from '@/world/mappedShips';
import type { WorldArea, WorldBuilding } from '@/world/types';

const water: WorldArea[] = [{ id: 'bay', kind: 'ocean', rings: [
  [{ x: -300, z: 0 }, { x: 300, z: 0 }, { x: 300, z: 400 }, { x: -300, z: 400 }],
  [{ x: 100, z: 100 }, { x: 180, z: 100 }, { x: 180, z: 180 }, { x: 100, z: 180 }],
] }];
/** A footprint of `long` by `wide` round (x, z), its long side `heading` round from +z. */
const footprint = (id: string, x: number, z: number, long: number, wide: number, heading = 0): WorldBuilding => ({
  id, height: 5, properties: {},
  rings: [[[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([side, end]) => {
    const across = side * wide / 2;
    const along = end * long / 2;
    return { x: x + across * Math.cos(heading) + along * Math.sin(heading), z: z - across * Math.sin(heading) + along * Math.cos(heading) };
  })],
});

describe('takeShips', () => {
  it('takes what is long, narrow and afloat, with its size and the way it lies', () => {
    const ship = footprint('ship', -100, 100, 60, 11, 0.7);
    const { buildings, ships } = takeShips([ship, footprint('house', 0, -80, 60, 11)], water);
    expect(buildings.map(({ id }) => id)).toEqual(['house']);
    expect(ships).toHaveLength(1);
    expect(ships[0].x).toBeCloseTo(-100, 3);
    expect(ships[0].z).toBeCloseTo(100, 3);
    expect(ships[0].length).toBeCloseTo(60, 3);
    expect(ships[0].beam).toBeCloseTo(11, 3);
    expect(Math.abs(Math.sin(ships[0].heading - 0.7))).toBeLessThan(1e-6);
  });

  it('leaves a house on stilts, a bathing hut, one half ashore, and one on an island', () => {
    const others = [
      footprint('square', -100, 100, 40, 30), footprint('hut', -100, 200, 14, 4),
      footprint('pier-house', 0, 10, 60, 10), footprint('island', 140, 140, 50, 10),
    ];
    const { buildings, ships } = takeShips(others, water);
    expect(buildings).toBe(others);
    expect(ships).toHaveLength(0);
  });

  it('counts the two halves a tile border cuts a ship into once', () => {
    const { buildings, ships } = takeShips([footprint('a', -100, 100, 40, 9), footprint('b', -100, 104, 40, 9)], water);
    expect(buildings).toHaveLength(0);
    expect(ships).toHaveLength(1);
  });
});
