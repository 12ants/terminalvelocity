import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { treeKey } from '@/world/props/farTrees';
import { createFarTreeInstances, createRootShadeInstances, createTreeInstances, createTreeMaterials, liftRootShade, setWoodShadeLight } from '@/world/build/geometry/treeMeshes';
import { treeProps } from '@/world/props/registerWorldProps';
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
    expect(position.count / 3).toBeLessThan(150);
  });

  it.each(FORMS)('%s: every face of the far tree looks outward and stays in its outline', (form) => {
    const mesh = createFarTreeInstances([tree(form, 0)], new THREE.MeshBasicMaterial()).children[0] as THREE.InstancedMesh;
    const position = mesh.geometry.getAttribute('position');
    const corners = mesh.geometry.index!;
    expect(corners.count / 3).toBeLessThan(14);
    const [a, b, c, out] = [0, 1, 2, 3].map(() => new THREE.Vector3());
    // The last three faces are the trunk's slivers.
    for (let index = 0; index < corners.count - 9; index += 3) {
      [a, b, c].forEach((corner, at) => corner.fromBufferAttribute(position, corners.getX(index + at)));
      for (const corner of [a, b, c]) {
        expect(Math.hypot(corner.x, corner.z)).toBeLessThanOrEqual(1);
        expect(corner.y).toBeLessThanOrEqual(1);
      }
      out.copy(a).add(b).add(c).divideScalar(3).sub(new THREE.Vector3(0, 0.7, 0));
      if (form === 'spruce' || form === 'cypress') out.y += 0.45;
      expect(b.sub(a).cross(c.sub(a)).dot(out)).toBeGreaterThan(0);
    }
  });

  it('draws a wood\'s trees as one simple model each, trunk and all', () => {
    const wood = (form: TreeForm, index: number) => ({ ...tree(form, index), stand: true });
    const group = createTreeInstances([wood('pine', 0), tree('birch', 1), wood('spruce', 2), wood('pine', 3)]);
    const meshes = group.children as THREE.InstancedMesh[];
    expect(Object.fromEntries(meshes.map((mesh) => [mesh.name, mesh.count])))
      .toEqual({ 'world:trees:birch': 1, 'world:trees:low-cone': 1, 'world:trees:low-high': 2, 'world:trees:trunks': 1 });
    for (const mesh of meshes.filter(({ name }) => name.includes('low-'))) {
      expect(mesh.geometry.index!.count / 3).toBeLessThan(14);
      // Its shadow is the patch at its roots.
      expect(mesh.castShadow).toBe(false);
    }
    expect(meshes.filter(({ castShadow }) => castShadow).map(({ name }) => name).sort()).toEqual(['world:trees:birch', 'world:trees:trunks']);
    const props = treeProps(group, [wood('pine', 0), tree('birch', 1), wood('spruce', 2), wood('pine', 3)], 0, 0);
    expect(props).toHaveLength(4);
    expect(props.map((prop) => prop.parts.map(({ mesh, index }) => `${mesh.name.slice(12)} ${index}`)))
      .toEqual([['low-high 0'], ['trunks 0', 'birch 0'], ['low-cone 0'], ['low-high 1']]);
  });

  it.each(FORMS)('%s: a wood\'s tree is the same from afar as near, so the change from one to the other cannot be seen', (form) => {
    const wood = { ...tree(form, 0), stand: true };
    const near = createTreeInstances([wood]).children[0] as THREE.InstancedMesh;
    const far = createFarTreeInstances([wood], new THREE.MeshBasicMaterial()).children[0] as THREE.InstancedMesh;
    for (const name of ['position', 'normal', 'color']) {
      expect(near.geometry.getAttribute(name).array).toEqual(far.geometry.getAttribute(name).array);
    }
    expect(near.geometry.index!.array).toEqual(far.geometry.index!.array);
    expect(near.instanceMatrix.array).toEqual(far.instanceMatrix.array);
    expect(near.instanceColor!.array).toEqual(far.instanceColor!.array);
    expect(near.receiveShadow).toBe(far.receiveShadow);
  });

  it.each(['pine', 'broadleaf', 'birch'] as const)('%s: a wood\'s crown near the player keeps to the outline the lamps clear', (form) => {
    const mesh = createTreeInstances([{ ...tree(form, 0), stand: true }]).children[0] as THREE.InstancedMesh;
    const position = mesh.geometry.getAttribute('position');
    const { base, extent } = TREE_CROWN_SHAPES[form];
    // All but the trunk's four corners.
    for (let index = 0; index < position.count - 4; index += 1) {
      const across = Math.hypot(position.getX(index), position.getZ(index));
      expect(Math.hypot(across, (position.getY(index) - base) / extent)).toBeLessThan(1.15);
    }
  });

  it('lays the root shade on the ground it stands on', () => {
    const roots = createRootShadeInstances([{ ...tree('pine', 0), slopeX: 0.3, slopeZ: -0.1 }], new THREE.MeshBasicMaterial());
    const matrix = new THREE.Matrix4();
    roots.getMatrixAt(0, matrix);
    const position = roots.geometry.getAttribute('position');
    for (let index = 0; index < position.count; index += 1) {
      const at = new THREE.Vector3().fromBufferAttribute(position, index).applyMatrix4(matrix);
      expect(at.y - (3 + 0.3 * at.x - 0.1 * at.z)).toBeCloseTo(0.015, 2);
    }
    expect(roots.castShadow).toBe(false);
  });

  it('takes the root shade from under one tree alone', () => {
    const roots = createRootShadeInstances([tree('pine', 0), tree('pine', 1)], new THREE.MeshBasicMaterial());
    const before = roots.instanceMatrix.array.slice(16);
    const { x, z } = tree('pine', 0);
    liftRootShade(roots, treeKey(x + 500, z));
    expect(roots.instanceMatrix.array[0]).not.toBe(0);
    liftRootShade(roots, treeKey(x, z));
    expect([...roots.instanceMatrix.array.slice(0, 12)]).toEqual(Array(12).fill(0));
    expect(roots.instanceMatrix.array[12]).toBeCloseTo(x);
    expect(roots.instanceMatrix.array.slice(16)).toEqual(before);
  });

  it('draws a wood\'s shade away from the light: long under a low sun, round under a closed sky', () => {
    const material = createTreeMaterials().woodShade;
    const shader = {
      uniforms: {} as Record<string, { value: THREE.Vector2 }>, vertexShader: '#include <common>\n#include <begin_vertex>\n#include <logdepthbuf_vertex>', fragmentShader: '#include <common>\n#include <logdepthbuf_fragment>',
    };
    material.onBeforeCompile(shader as never, null as never);
    const away = shader.uniforms.uWoodShadeAway.value;
    setWoodShadeLight(new THREE.Vector3(1, 2, 0).normalize());
    expect(away.x).toBeCloseTo(-0.5);
    expect(away.y).toBeCloseTo(0);
    setWoodShadeLight(new THREE.Vector3(1, 0.02, 0).normalize());
    expect(away.length()).toBeCloseTo(0.6);
    setWoodShadeLight(new THREE.Vector3(1, 2, 0).normalize(), 1);
    expect(away.length()).toBeCloseTo(0);
    setWoodShadeLight(new THREE.Vector3(0, 1, 0));
    expect(away.length()).toBe(0);
    // Unturned, or each would point its own way.
    const patches = createRootShadeInstances([{ ...tree('pine', 0), yaw: 2, stand: true }], material, true);
    const matrix = new THREE.Matrix4();
    patches.getMatrixAt(0, matrix);
    const east = new THREE.Vector3(1, 0, 0).transformDirection(matrix);
    expect(east.x).toBeCloseTo(1);
  });

  it('gives each batch its own geometry, since a batch disposes of it with its cell', () => {
    const [a, b] = [0, 1].map((index) => createTreeInstances([tree('spruce', index)]).children[0] as THREE.InstancedMesh);
    expect(a.geometry).not.toBe(b.geometry);
  });
});
