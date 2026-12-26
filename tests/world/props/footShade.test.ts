import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createFootShade, createFootShadeMaterial, planPropShade, type FootPatch, type FootedProp } from '@/world/props/footShade';
import { benchColliders, noSignColliders, streetLightColliders, type PropKind } from '@/world/props/propProfiles';
import type { Collider } from '@/physics/types';

const flat = () => 0;
const prop = (kind: PropKind, colliders: Collider[], yaw = 0, y = 0): FootedProp => ({ kind, colliders, yaw, position: new THREE.Vector3(10, y, 20) });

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
