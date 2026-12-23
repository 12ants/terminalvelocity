import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { fixTransforms, skipTransformsWhileHidden } from '@/world/render/stillTransforms';

const worldX = (object: THREE.Object3D) => object.matrixWorld.elements[12];

describe('fixTransforms', () => {
  it('keeps each object where it stood, and leaves the moving ones to move', () => {
    const root = new THREE.Group();
    const placed = new THREE.Object3D();
    placed.position.x = 5;
    const plane = new THREE.Object3D();
    root.add(placed, plane);
    fixTransforms(root, [plane]);
    plane.position.x = 7;
    root.updateMatrixWorld();
    expect(worldX(placed)).toBe(5);
    expect(worldX(plane)).toBe(7);
    expect(placed.matrixAutoUpdate).toBe(false);
    plane.position.x = 9;
    root.updateMatrixWorld();
    expect(worldX(plane)).toBe(9);
  });
});

describe('skipTransformsWhileHidden', () => {
  it('catches up with what its parent did while it was hidden', () => {
    const bus = new THREE.Group();
    const body = new THREE.Group();
    const seat = new THREE.Object3D();
    seat.position.x = 1;
    bus.add(body);
    body.add(seat);
    skipTransformsWhileHidden(body);
    bus.updateMatrixWorld();
    expect(worldX(seat)).toBe(1);
    body.visible = false;
    bus.position.x = 100;
    bus.updateMatrixWorld();
    expect(worldX(seat)).toBe(1);
    body.visible = true;
    bus.updateMatrixWorld();
    expect(worldX(seat)).toBe(101);
  });
});
