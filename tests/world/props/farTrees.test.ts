import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createFarTrees as createFarTreesWith, farTreeWidth, FAR_TREE_RANKS_KEY, TREE_KEYS_KEY, treeKey, woodShareAt, type TreesTaken } from '@/world/props/farTrees';
import { createViewWatch } from '@/world/render/viewWatch';

const FADING = new THREE.MeshBasicMaterial();
const createFarTrees = () => createFarTreesWith(FADING);
/** The trees at these x taken by the near ones, or by a lamp. */
const taking = (near: readonly number[] = [], lamps: readonly number[] = [], revision = 0): TreesTaken => ({
  revision,
  reach: 0,
  drawnNear: (key) => near.some((x) => treeKey(x, 0) === key),
  cleared: (key) => lamps.some((x) => treeKey(x, 0) === key),
});

/** A cell's batch with a tree at each x, of the rank given. */
function cell(xs: readonly number[], rank = 0): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), xs.length);
  mesh.name = 'world:far-trees:cone';
  xs.forEach((x, index) => {
    mesh.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x, 0, 0));
    mesh.setColorAt(index, new THREE.Color(x, 0, 0));
  });
  mesh.userData[FAR_TREE_RANKS_KEY] = new Float32Array(xs.length).fill(rank);
  mesh.userData[TREE_KEYS_KEY] = Float64Array.from(xs, (x) => treeKey(x, 0));
  return mesh;
}

function lookAlong(x: 1 | -1) {
  const watch = createViewWatch();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1_000);
  camera.lookAt(x, 0, 0);
  camera.updateMatrixWorld();
  return { watch, view: watch.look(camera, 600) };
}

const placesOf = (mesh: THREE.InstancedMesh) =>
  Array.from({ length: mesh.count }, (_value, index) => mesh.instanceMatrix.array[index * 16 + 12]).sort((a, b) => a - b);

const NEAR = taking([20]);

describe('the far trees', () => {
  it('draws one batch of those in view, past the near trees and short of the fog', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const cells = [cell([20, 130, 300]), cell([-300, 500, 900])];
    expect(trees.update(cells, watch, view, 0, 0, 100, NEAR)).toBe(true);
    expect(trees.group.children).toHaveLength(1);
    const drawn = trees.group.children[0] as THREE.InstancedMesh;
    expect(placesOf(drawn)).toEqual([130, 300, 500]);
    for (let index = 0; index < drawn.count; index += 1) {
      expect(drawn.instanceColor!.array[index * 3]).toBe(drawn.instanceMatrix.array[index * 16 + 12]);
    }
    // The same view of the same trees.
    expect(trees.update(cells, watch, view, 0, 0, 100, NEAR)).toBe(false);
    // One cell gone, and then all.
    expect(trees.update(cells.slice(1), watch, view, 0, 0, 100, NEAR)).toBe(true);
    expect(placesOf(drawn)).toEqual([500]);
    trees.update([], watch, view, 0, 0, 100, NEAR);
    expect(drawn.visible).toBe(false);
  });

  it('draws a wood\'s tree at any distance unless the near trees have that very one, and never dissolves it', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const wood = [cell([20, 60, 95, 130], 0.5)];
    trees.update(wood, watch, view, 0, 0, 100, taking());
    const drawn = trees.group.children[0] as THREE.InstancedMesh;
    expect(placesOf(drawn)).toEqual([20, 60, 95, 130]);
    // The near ones have come for two, and a lamp stands where a third did.
    expect(trees.update(wood, watch, view, 0, 0, 100, taking([20, 130], [95], 1))).toBe(true);
    expect(placesOf(drawn)).toEqual([60]);
    expect(trees.group.children).toHaveLength(1);
  });

  it('dissolves a tree outside a wood into its near model, once that is there', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const park = [cell([20, 60, 130, 200])];
    trees.update(park, watch, view, 0, 0, 100, taking([20, 130]));
    const [whole, fading] = trees.group.children as THREE.InstancedMesh[];
    expect(placesOf(whole)).toEqual([60, 200]);
    expect(fading.material).toBe(FADING);
    expect(placesOf(fading)).toEqual([130]);
  });

  it('adds trees that have just come in, each frame, to those already drawn', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const [here, there] = [cell([200, -210, 220, 230]), cell([300, 310])];
    here.count = 1;
    there.count = 1;
    const update = () => trees.update([here, there], watch, view, 0, 0, 100, NEAR);
    update();
    const drawn = trees.group.children[0] as THREE.InstancedMesh;
    expect(placesOf(drawn)).toEqual([200, 300]);
    // As the renderer does once it has sent them.
    drawn.instanceMatrix.clearUpdateRanges();
    here.count = 3;
    expect(update()).toBe(true);
    expect(placesOf(drawn)).toEqual([200, 220, 300]);
    // Only the new one is sent.
    expect(drawn.instanceMatrix.updateRanges).toEqual([{ start: 32, count: 16 }]);
    here.count = 4;
    there.count = 2;
    update();
    expect(placesOf(drawn)).toEqual([200, 220, 230, 300, 310]);
    expect(update()).toBe(false);
  });

  it('dissolves a tree that comes in on the edge all the same', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const park = cell([60, 130]);
    park.count = 1;
    trees.update([park], watch, view, 0, 0, 100, taking([130]));
    park.count = 2;
    trees.update([park], watch, view, 0, 0, 100, taking([130]));
    const [whole, fading] = trees.group.children as THREE.InstancedMesh[];
    expect(placesOf(whole)).toEqual([60]);
    expect(placesOf(fading)).toEqual([130]);
  });

  it('thins a wood with distance, the rest as much wider, and never a tree outside one', () => {
    expect(woodShareAt(100)).toBe(1);
    expect(woodShareAt(1_000)).toBeCloseTo(0.4);
    for (const distance of [0, 200, 400, 600]) expect(farTreeWidth(0, distance)).toBe(1);
    expect(farTreeWidth(0.99, 100)).toBe(1);
    // However far out the near trees go.
    expect(farTreeWidth(0.99, 300)).toBe(0);
    expect(farTreeWidth(0.99, 300, 300)).toBe(1);
    expect(farTreeWidth(0.99, 600)).toBe(0);
    expect(farTreeWidth(0.05, 600)).toBeCloseTo(1 / Math.sqrt(0.4));
    // As wide in all as the whole wood seen edge on, give or take those on their way out.
    const ranks = Array.from({ length: 1_000 }, (_value, index) => (index + 0.5) / 1_000);
    for (const distance of [100, 250, 420, 600]) {
      const cover = ranks.reduce((sum, rank) => sum + farTreeWidth(rank, distance) ** 2, 0) / ranks.length;
      expect(cover).toBeGreaterThan(0.85);
      expect(cover).toBeLessThan(1.1);
    }
  });

  it('shrinks a tree away rather than dropping it whole', () => {
    let last = farTreeWidth(0.8, 140);
    for (let distance = 141; distance < 420; distance += 1) {
      const width = farTreeWidth(0.8, distance);
      expect(Math.abs(width - last)).toBeLessThan(0.06);
      last = width;
    }
    expect(last).toBe(0);
  });
});
