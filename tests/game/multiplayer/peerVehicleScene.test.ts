import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

// A stand-in for the GLB: a body and, as Sketchbook authors them, a hull box tagged
// `collision` that the game is meant to hide.
vi.mock('@/game/vehicles/gtaVehicleModel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/game/vehicles/gtaVehicleModel')>();
  return {
    ...actual,
    instantiateGtaVehicleScene: async () => {
      const scene = new THREE.Group();
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial()));
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
      hull.userData = { data: 'collision', shape: 'box' };
      hull.name = 'hull';
      scene.add(hull);
      return scene;
    },
  };
});

import { loadVehicleScene } from '@/game/multiplayer/remoteAvatars';

describe("a peer's vehicle model", () => {
  it('hides the physics hull, so no solid box shows inside the cabin', async () => {
    const model = await loadVehicleScene('helicopter');
    expect(model).not.toBeNull();
    const hull = model!.scene.getObjectByName('hull')!;
    expect(hull.visible).toBe(false);
  });
});
