import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createShadowStandIns } from '@/world/render/shadowPrograms';

describe('createShadowStandIns', () => {
  it('has a caster of each kind, each with a depth material of its own', () => {
    const casters = createShadowStandIns().children as THREE.Mesh[];
    const materials = casters.map((mesh) => mesh.material as THREE.MeshDepthMaterial);
    expect(new Set(materials).size).toBe(casters.length);
    expect(materials.every((material) => material.isMeshDepthMaterial)).toBe(true);
    const kinds = casters.map((mesh, index) => [
      materials[index].side, !!materials[index].map, mesh instanceof THREE.SkinnedMesh,
      mesh instanceof THREE.InstancedMesh, !!(mesh as THREE.InstancedMesh).instanceColor,
      mesh.geometry.hasAttribute('normal'),
    ].join());
    expect(new Set(kinds).size).toBe(kinds.length);
  });
});
