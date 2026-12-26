import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createNearTrees, GATHER_SLACK } from '@/world/props/nearTrees';

/** A cell's batch with a tree at each x, on the line z = 0. */
function batch(name: string, xs: readonly number[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), xs.length);
  mesh.name = name;
  mesh.castShadow = true;
  xs.forEach((x, index) => {
    mesh.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x, 0, 0));
    mesh.setColorAt(index, new THREE.Color(x, 0, 0));
  });
  return mesh;
}

/** At the origin, looking along +x or -x. */
function cameraToward(x: 1 | -1): THREE.PerspectiveCamera {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1_000);
  camera.lookAt(x, 0, 0);
  camera.updateMatrixWorld();
  return camera;
}

const drawn = (trees: ReturnType<typeof createNearTrees>, part = 'trunks') =>
  trees.group.children.find((child) => child.name === `world:near-trees:${part}`) as THREE.InstancedMesh;
const placesOf = (mesh: THREE.InstancedMesh, count = mesh.count) =>
  Array.from({ length: count }, (_value, index) => mesh.instanceMatrix.array[index * 16 + 12]).sort((a, b) => a - b);
function shadowed(mesh: THREE.InstancedMesh): number {
  const call = (hook: 'onBeforeShadow' | 'onAfterShadow') => (mesh[hook] as unknown as () => void)();
  call('onBeforeShadow');
  const { count } = mesh;
  call('onAfterShadow');
  return count;
}

describe('the near trees', () => {
  it('draws one batch of what stands within reach, out of every cell', () => {
    const trees = createNearTrees();
    const cells = [batch('world:trees:trunks', [10, 50, 400]), batch('world:trees:trunks', [80, 900])];
    expect(trees.update(cells, 0, 0, 100)).toBe(true);
    trees.look(cameraToward(1));
    expect(trees.group.children).toHaveLength(1);
    expect(placesOf(drawn(trees))).toEqual([10, 50, 80]);
    // Each with its own colour still.
    const mesh = drawn(trees);
    for (let index = 0; index < mesh.count; index += 1) {
      expect(mesh.instanceColor!.array[index * 3]).toBe(mesh.instanceMatrix.array[index * 16 + 12]);
    }
  });

  it('leaves the trees behind the camera out of the picture and in the shadow map', () => {
    const trees = createNearTrees();
    trees.update([batch('world:trees:trunks', [-90, -80, 60, 70])], 0, 0, 100);
    trees.look(cameraToward(1));
    expect(placesOf(drawn(trees))).toEqual([60, 70]);
    expect(shadowed(drawn(trees))).toBe(4);
    expect(drawn(trees).count).toBe(2);
    trees.look(cameraToward(-1));
    expect(placesOf(drawn(trees))).toEqual([-90, -80]);
    // All still there: none was lost in the reordering.
    expect(placesOf(drawn(trees), 4)).toEqual([-90, -80, 60, 70]);
  });

  it('gathers again only once the player has gone far enough, a cell has changed or a tree has moved', () => {
    const trees = createNearTrees();
    const cell = batch('world:trees:trunks', [10, 50, 130]);
    trees.update([cell], 0, 0, 100);
    expect(trees.update([cell], 0, 0, 100)).toBe(false);
    expect(trees.update([cell], GATHER_SLACK - 1, 0, 100)).toBe(false);
    expect(trees.update([cell], GATHER_SLACK + 1, 0, 100)).toBe(true);
    trees.look(cameraToward(1));
    expect(placesOf(drawn(trees))).toEqual([10, 50, 130]);

    cell.setMatrixAt(1, new THREE.Matrix4().makeTranslation(52, 0, 0));
    cell.instanceMatrix.needsUpdate = true;
    expect(trees.update([cell], GATHER_SLACK + 1, 0, 100)).toBe(true);
    trees.look(cameraToward(1));
    expect(placesOf(drawn(trees))).toEqual([10, 52, 130]);

    expect(trees.update([], GATHER_SLACK + 1, 0, 100)).toBe(true);
    trees.look(cameraToward(1));
    expect(drawn(trees).visible).toBe(false);
  });

  it('says when the shadows need drawing again: not for trees that throw none', () => {
    const trees = createNearTrees();
    const wood = batch('world:trees:low-cone', [10]);
    wood.castShadow = false;
    trees.update([wood], 0, 0, 100);
    expect(trees.shadowsMoved()).toBe(false);
    trees.update([wood, batch('world:trees:trunks', [20])], 0, 0, 100);
    expect(trees.shadowsMoved()).toBe(true);
    // Gone again, and their shadow with them.
    trees.update([wood], 0, 0, 100);
    expect(trees.shadowsMoved()).toBe(true);
    trees.update([wood], 50, 0, 100);
    expect(trees.shadowsMoved()).toBe(false);
  });

  it('makes room when a wood holds more than the batch did', () => {
    const trees = createNearTrees();
    trees.update([batch('world:trees:trunks', [10])], 0, 0, 100);
    trees.update([batch('world:trees:trunks', Array.from({ length: 300 }, (_value, index) => 40 + index / 10))], 0, 0, 100);
    trees.look(cameraToward(1));
    expect(trees.group.children).toHaveLength(1);
    expect(drawn(trees).count).toBe(300);
  });
});
