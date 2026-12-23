import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createTreeInstances } from '@/world/build/geometry/treeMeshes';
import { TREE_CROWN_SHAPES, type TreeForm, type TreePlacement } from '@/world/terrain/vegetation';

const FORMS: TreeForm[] = ['spruce', 'pine', 'broadleaf', 'birch', 'palm', 'cypress', 'umbrella'];
const tree = (form: TreeForm, index: number): TreePlacement => ({
  x: index * 10, y: 3, z: 0, kind: form === 'spruce' || form === 'pine' ? 'needleleaf' : 'broadleaf', form,
  height: 12, radius: 3, yaw: index, tint: (index * 0.37) % 1,
});

describe('tree instances', () => {
  it('draws a trunk for every tree and a crown mesh for each form there is', () => {
    const group = createTreeInstances([tree('pine', 0), tree('birch', 1), tree('pine', 2)]);
    const counts = Object.fromEntries((group.children as THREE.InstancedMesh[]).map((mesh) => [mesh.name, mesh.count]));
    expect(counts).toEqual({ 'world:trees:pine': 2, 'world:trees:birch': 1, 'world:trees:trunks': 3 });
  });

  it.each(FORMS)('%s: the crown keeps inside the outline lamps and the camera measure it by', (form) => {
    const mesh = createTreeInstances([tree(form, 0)]).children[0] as THREE.InstancedMesh;
    const position = mesh.geometry.getAttribute('position');
    const cone = TREE_CROWN_SHAPES[form].outline === 'cone';
    for (let index = 0; index < position.count; index += 1) {
      const across = Math.hypot(position.getX(index), position.getZ(index));
      expect(across).toBeLessThanOrEqual(1 + 1e-6);
      if (cone) expect(position.getY(index)).toBeGreaterThanOrEqual(0);
      else expect(Math.hypot(across, position.getY(index))).toBeLessThanOrEqual(1 + 1e-6);
      expect(position.getY(index)).toBeLessThanOrEqual(1 + 1e-6);
    }
    // Thousands of these are drawn, twice over with shadows.
    expect(position.count / 3).toBeLessThan(210);
  });

  it('gives each batch its own geometry, since a batch disposes of it with its cell', () => {
    const [a, b] = [0, 1].map((index) => createTreeInstances([tree('spruce', index)]).children[0] as THREE.InstancedMesh);
    expect(a.geometry).not.toBe(b.geometry);
  });
});
