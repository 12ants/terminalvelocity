import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { landmarkColliderBlocks, LANDMARK_COLLIDER_CELL } from '@/world/landmarks/landmarkColliders';
import { landmarkColliderBuildings } from '@/world/landmarks/landmarkGeometry';
import { polygonArea } from '@/world/orientedRect';
import type { LocalPoint } from '@/world/types';

/** A solid block as a landmark mesh draws one: a box from the ground up, in local meters. */
function block(x: number, z: number, width: number, depth: number, height: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth).translate(x, height / 2, z);
}

const rect = (x0: number, z0: number, x1: number, z1: number): LocalPoint[] => [
  { x: x0, z: z0 }, { x: x1, z: z0 }, { x: x1, z: z1 }, { x: x0, z: z1 },
];

/** Area of blocks whose top is within a step of `top`. */
const areaAt = (blocks: ReturnType<typeof landmarkColliderBlocks>, top: number) => blocks
  .filter((b) => Math.abs(b.top - top) < 0.5)
  .reduce((sum, b) => sum + polygonArea(b.ring), 0);

describe('world/landmarks/landmarkColliders', () => {
  it('steps a tower on a podium instead of extruding the whole footprint to the top', () => {
    // A 40 x 20 m podium 8 m high with a 10 x 10 m tower to 60 m on it: the case that made
    // Hötorgsskraporna's whole block one 66 m wall.
    const podium = block(0, 0, 40, 20, 8);
    // Off the grid by half a metre: walls exactly on cell centres would count both sides.
    const tower = block(10.5, 0.5, 10, 10, 60);
    const blocks = landmarkColliderBlocks([podium, tower], rect(-20, -10, 20, 10));
    expect(areaAt(blocks, 60)).toBeCloseTo(100, -1);
    expect(areaAt(blocks, 8)).toBeCloseTo(800 - 100, -1);
    expect(Math.max(...blocks.map((b) => b.top))).toBeCloseTo(60, 5);
    // Merged, not a box per cell: the podium round a tower is a handful of rectangles.
    expect(blocks.length).toBeLessThan(10);
  });

  it('leaves a courtyard open and keeps ground-level surfaces out', () => {
    // Four 4 m-thick wings round a 12 x 12 m yard, and a paved forecourt drawn at 0.2 m.
    const wings = [
      block(0, -8, 20, 4, 15),
      block(0, 8, 20, 4, 15),
      block(-8, 0, 4, 12, 15),
      block(8, 0, 4, 12, 15),
    ];
    const forecourt = block(0, 20, 20, 10, 0.2);
    const blocks = landmarkColliderBlocks([...wings, forecourt], rect(-10, -10, 10, 10));
    const covers = (x: number, z: number) => blocks.some((b) => {
      const xs = b.ring.map((p) => p.x);
      const zs = b.ring.map((p) => p.z);
      return x > Math.min(...xs) && x < Math.max(...xs) && z > Math.min(...zs) && z < Math.max(...zs);
    });
    expect(covers(0, 0)).toBe(false);
    expect(covers(0, 20)).toBe(false);
    expect(covers(0, -8)).toBe(true);
    expect(covers(8, 0)).toBe(true);
  });

  it('runs the blocks square to a rotated footprint', () => {
    const angle = Math.PI / 6;
    const geometry = block(0, 0, 30, 14, 20).rotateY(-angle);
    const footprint = rect(-15, -7, 15, 7).map(({ x, z }) => ({
      x: x * Math.cos(angle) - z * Math.sin(angle),
      z: x * Math.sin(angle) + z * Math.cos(angle),
    }));
    const blocks = landmarkColliderBlocks([geometry], footprint);
    // Square to the walls, the whole roof merges into one rectangle within a cell of it.
    expect(blocks).toHaveLength(1);
    expect(polygonArea(blocks[0].ring)).toBeGreaterThan(30 * 14 - 2 * LANDMARK_COLLIDER_CELL * (30 + 14));
    expect(polygonArea(blocks[0].ring)).toBeLessThan(30 * 14 + 2 * LANDMARK_COLLIDER_CELL * (30 + 14));
  });

  it('tops each collider at the model\'s roof over the landmark\'s snapped base', () => {
    const blocks = landmarkColliderBlocks([block(0, 0, 10, 10, 30)], rect(-5, -5, 5, 5));
    // Landmark snapped to 12 m.
    const [building] = landmarkColliderBuildings([
      { id: 'tile:tower', footprints: [], minY: 0, maxY: 30, colliderBlocks: blocks, group: { position: { y: 12 } } },
    ]);
    // Without terrain the ground is 0: the top lands at 12 + 30 above it.
    expect(building.height).toBeCloseTo(42, 5);
    expect(building.id).toBe('mapbox-landmark:tile:tower:b0');
    expect(building.properties.landmark).toBe(true);
  });
});
