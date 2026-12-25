import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createFarTrees, farTreeWidth, FAR_TREE_RANKS_KEY, woodShareAt } from '@/world/props/farTrees';
import { createViewWatch } from '@/world/render/viewWatch';

/** A cell's batch with a tree at each x, of the rank given. */
function cell(xs: readonly number[], rank = 0): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), xs.length);
  mesh.name = 'world:far-trees:cone';
  xs.forEach((x, index) => {
    mesh.setMatrixAt(index, new THREE.Matrix4().makeTranslation(x, 0, 0));
    mesh.setColorAt(index, new THREE.Color(x, 0, 0));
  });
  mesh.userData[FAR_TREE_RANKS_KEY] = new Float32Array(xs.length).fill(rank);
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

describe('the far trees', () => {
  it('draws one batch of those in view, past the near trees and short of the fog', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const cells = [cell([20, 130, 300]), cell([-300, 500, 900])];
    expect(trees.update(cells, watch, view, 0, 0, 100)).toBe(true);
    expect(trees.group.children).toHaveLength(1);
    const drawn = trees.group.children[0] as THREE.InstancedMesh;
    expect(placesOf(drawn)).toEqual([130, 300, 500]);
    for (let index = 0; index < drawn.count; index += 1) {
      expect(drawn.instanceColor!.array[index * 3]).toBe(drawn.instanceMatrix.array[index * 16 + 12]);
    }
    // The same view of the same trees.
    expect(trees.update(cells, watch, view, 0, 0, 100)).toBe(false);
    // One cell gone, and then all.
    expect(trees.update(cells.slice(1), watch, view, 0, 0, 100)).toBe(true);
    expect(placesOf(drawn)).toEqual([500]);
    trees.update([], watch, view, 0, 0, 100);
    expect(drawn.visible).toBe(false);
  });

  it('waits a few frames between gathers while trees come in', () => {
    const trees = createFarTrees();
    const { watch, view } = lookAlong(1);
    const coming = cell([200, 300]);
    coming.count = 1;
    trees.update([coming], watch, view, 0, 0, 100);
    coming.count = 2;
    let frames = 1;
    while (!trees.update([coming], watch, view, 0, 0, 100)) frames += 1;
    expect(frames).toBeGreaterThan(1);
    expect((trees.group.children[0] as THREE.InstancedMesh).count).toBe(2);
  });

  it('thins a wood with distance, the rest as much wider, and never a tree outside one', () => {
    expect(woodShareAt(100)).toBe(1);
    expect(woodShareAt(1_000)).toBeCloseTo(0.4);
    for (const distance of [0, 200, 400, 600]) expect(farTreeWidth(0, distance)).toBe(1);
    expect(farTreeWidth(0.99, 100)).toBe(1);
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
