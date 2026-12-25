import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFootShade, createFootShadeMaterial, planPropShade, planWallShadeJob, type FootPatch, type FootedProp } from '@/world/props/footShade';
import { benchColliders, noSignColliders, streetLightColliders, type PropKind } from '@/world/props/propProfiles';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import type { Collider } from '@/physics/types';

const flat = () => 0;
const prop = (kind: PropKind, colliders: Collider[], yaw = 0, y = 0): FootedProp => ({ kind, colliders, yaw, position: new THREE.Vector3(10, y, 20) });
const square = (min: number, max: number): LocalPoint[] => [
  { x: min, z: min }, { x: max, z: min }, { x: max, z: max }, { x: min, z: max },
];
const house = (id: string, ...rings: LocalPoint[][]): WorldBuilding => ({ id, height: 12, rings, properties: {} });

function wallsOf(buildings: WorldBuilding[], groundAt: (x: number, z: number) => number = flat, dry?: (x: number, z: number) => boolean): FootPatch[] {
  const job = planWallShadeJob(buildings, 0, 0, 100, groundAt, dry);
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}

/** Square metres a patch covers, positive where it faces up. */
function areaOf({ corners }: FootPatch): number {
  let twice = 0;
  corners.forEach((a, index) => {
    const b = corners[(index + 1) % corners.length];
    twice += a.z * b.x - a.x * b.z;
  });
  return twice / 2;
}

describe('planPropShade', () => {
  it('lies round the foot of a post, facing up', () => {
    const [patch, ...rest] = planPropShade([prop('street-light', streetLightColliders())], flat);
    expect(rest).toHaveLength(0);
    expect(areaOf(patch)).toBeGreaterThan(0);
    const middle = patch.corners.reduce((sum, corner) => sum.add(corner), new THREE.Vector3()).divideScalar(4);
    expect([middle.x, middle.z]).toEqual([expect.closeTo(10, 6), expect.closeTo(20, 6)]);
  });

  it('lies under each foot of a board on two pillars, and not under the board', () => {
    expect(planPropShade([prop('no-sign', noSignColliders())], flat)).toHaveLength(2);
  });

  it('turns with the prop', () => {
    const [patch] = planPropShade([prop('bench', benchColliders(), Math.PI / 2)], flat);
    const along = (axis: 'x' | 'z') => Math.max(...patch.corners.map((corner) => corner[axis])) - Math.min(...patch.corners.map((corner) => corner[axis]));
    expect(along('z')).toBeGreaterThan(along('x') + 1);
  });

  it('follows a slope, but stays on the pavement beside a drop', () => {
    const slope = planPropShade([prop('street-light', streetLightColliders())], (x) => (x - 10) * 0.1)[0];
    expect(slope.corners[2].y).toBeGreaterThan(slope.corners[0].y);
    const edge = planPropShade([prop('street-light', streetLightColliders(), 0, 5)], (x) => (x > 10 ? 0 : 5))[0];
    expect(new Set(edge.corners.map((corner) => corner.y)).size).toBe(1);
  });

  it('leaves trees and railings alone', () => {
    expect(planPropShade([prop('tree', streetLightColliders()), prop('railing', streetLightColliders())], flat)).toEqual([]);
  });
});

describe('planWallShadeJob', () => {
  it('rings a house without a gap or a doubled corner, whichever way it is wound', () => {
    for (const ring of [square(-4, 4), square(-4, 4).reverse()]) {
      const patches = wallsOf([house('a', ring)]);
      expect(patches).toHaveLength(4);
      const { reach } = patches[0];
      for (const patch of patches) expect(areaOf(patch)).toBeGreaterThan(0);
      expect(patches.reduce((sum, patch) => sum + areaOf(patch), 0)).toBeCloseTo((8 + 2 * reach) ** 2 - 64, 4);
    }
  });

  it('lies inside a courtyard', () => {
    const inner = wallsOf([house('a', square(-20, 20), square(-4, 4))]).filter(({ corners }) => corners.every(({ x, z }) => Math.abs(x) < 5 && Math.abs(z) < 5));
    expect(inner).toHaveLength(4);
    for (const { corners } of inner) for (const { x, z } of corners) expect(Math.max(Math.abs(x), Math.abs(z))).toBeLessThanOrEqual(4.001);
  });

  it('skips a wall in another house, over water, and a part that starts in the air', () => {
    const next = square(-4, 4).map(({ x, z }) => ({ x: x + 8, z }));
    expect(wallsOf([house('a', square(-4, 4)), house('b', next)])).toHaveLength(6);
    expect(wallsOf([house('a', square(-4, 4))], flat, (x) => x < 4)).toHaveLength(3);
    expect(wallsOf([{ ...house('a', square(-4, 4)), minHeight: 3 }])).toEqual([]);
  });

  it('lays a long wall in lengths, for the ground to bend under', () => {
    const patches = wallsOf([house('a', square(-20, 20))], (x) => Math.abs(x) * 0.05);
    expect(patches).toHaveLength(16);
    expect(Math.min(...patches.flatMap(({ corners }) => corners.map(({ y }) => y)))).toBeLessThan(0.1);
  });
});

describe('createFootShade', () => {
  it('is one mesh, placed so that its dirt lies still from one street layer to the next', () => {
    const patches = planPropShade([prop('street-light', streetLightColliders())], flat);
    const material = createFootShadeMaterial();
    expect(createFootShade([], material, 0, 0)).toBeNull();
    for (const x of [0, 500]) {
      const mesh = createFootShade(patches, material, x, 0)!;
      expect(mesh.position.x % 64).toBe(0);
      expect(mesh.position.x + mesh.geometry.getAttribute('position').getX(0)).toBeCloseTo(patches[0].corners[0].x, 3);
    }
  });
});
