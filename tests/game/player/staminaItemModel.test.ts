import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createStaminaItemModel, itemBob, itemSpin, ITEM_BOB_AMPLITUDE } from '@/game/player/staminaItemModel';
import { ITEM_CAPACITY, ITEM_HOVER, type PlacedItem } from '@/game/player/staminaItems';

const items: PlacedItem[] = [
  { key: 3, x: 10, y: 0, z: 5, onRoof: false },
  { key: 8, x: -4, y: 12, z: 30, onRoof: true },
];

describe('the stamina items as drawn', () => {
  it('bob and turn as a pure function of the clock, each on its own phase', () => {
    expect(itemBob(12.5, 3)).toBe(itemBob(12.5, 3));
    expect(itemSpin(12.5, 3)).toBe(itemSpin(12.5, 3));
    expect(itemBob(0, 3)).not.toBe(itemBob(0, 8));
    for (let t = 0; t < 10; t += 0.37) {
      expect(Math.abs(itemBob(t, 3) - ITEM_HOVER)).toBeLessThanOrEqual(ITEM_BOB_AMPLITUDE + 1e-9);
    }
  });

  it('draws one instance per placed item, over its surface, the same after any history', () => {
    const model = createStaminaItemModel();
    model.update(items, 4);
    expect(model.mesh.count).toBe(2);
    const matrix = new THREE.Matrix4();
    model.mesh.getMatrixAt(1, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    expect(position.y).toBeCloseTo(12 + itemBob(4, 8));
    // A frame dropped or redrawn many times over shows the same thing.
    const again = createStaminaItemModel();
    for (let t = 0; t < 4; t += 0.016) again.update(items, t);
    again.update(items, 4);
    const other = new THREE.Matrix4();
    again.mesh.getMatrixAt(1, other);
    expect(other.elements).toEqual(matrix.elements);
    model.update([], 5);
    expect(model.mesh.count).toBe(0);
    expect(model.mesh.instanceMatrix.count).toBe(ITEM_CAPACITY);
    model.dispose();
    again.dispose();
  });

  it('leaves the scene and frees its buffers on dispose', () => {
    const scene = new THREE.Scene();
    const model = createStaminaItemModel();
    scene.add(model.mesh);
    let disposed = 0;
    model.mesh.geometry.addEventListener('dispose', () => { disposed += 1; });
    (model.mesh.material as THREE.Material).addEventListener('dispose', () => { disposed += 1; });
    model.dispose();
    expect(scene.children).not.toContain(model.mesh);
    expect(disposed).toBe(2);
  });
});
