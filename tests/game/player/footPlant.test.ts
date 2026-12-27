import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { boxmanClipStands } from '@/game/player/boxmanAnimation';
import { createFootPlant } from '@/game/player/footPlant';

/** Two legs a metre long on a hip bone each, a sole at each foot, at half size in a group stood
 * at (3, 7, -2). */
function body() {
  const position: number[] = [];
  const skinIndex: number[] = [];
  const skinWeight: number[] = [];
  [-0.2, 0.2].forEach((x, leg) => {
    for (const [dx, y, dz] of [[-0.05, 0, -0.1], [0.05, 0, -0.1], [0, 0, 0.2], [0, 1, 0]]) {
      position.push(x + dx, y, dz);
      skinIndex.push(leg, 0, 0, 0);
      skinWeight.push(1, 0, 0, 0);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
  const hips = [-0.2, 0.2].map((x) => {
    const bone = new THREE.Bone();
    bone.position.set(x, 1, 0);
    mesh.add(bone);
    return bone;
  });
  const character = new THREE.Group();
  character.scale.setScalar(0.5);
  character.add(mesh);
  const group = new THREE.Group();
  group.position.set(3, 7, -2);
  group.add(character);
  group.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(hips));
  const lowest = () => {
    group.updateMatrixWorld(true);
    const point = new THREE.Vector3();
    return Math.min(...Array.from({ length: 8 }, (_, index) => mesh.getVertexPosition(index, point).applyMatrix4(mesh.matrixWorld).y));
  };
  return { group, character, hips, lowest };
}

describe('createFootPlant', () => {
  it('lifts a pose whose soles are under the ground until the lowest stands on it', () => {
    const { group, character, hips, lowest } = body();
    const plant = createFootPlant(group, character);
    hips[0].position.y -= 0.08;
    hips[1].position.y -= 0.03;
    expect(lowest()).toBeCloseTo(6.96, 5);
    plant.update(true, 1 / 60);
    expect(lowest()).toBeCloseTo(7, 5);
    // Again from there, not on top of it.
    plant.update(true, 1 / 60);
    expect(lowest()).toBeCloseTo(7, 5);
  });

  it('never lets a body down, whose feet a stride has off the ground', () => {
    const { group, character, hips, lowest } = body();
    const plant = createFootPlant(group, character);
    for (const hip of hips) hip.position.y += 0.1;
    plant.update(true, 1 / 60);
    expect(lowest()).toBeCloseTo(7.05, 5);
  });

  it('gives the lift up gradually in the air and in a seat', () => {
    const { group, character, hips } = body();
    const plant = createFootPlant(group, character);
    for (const hip of hips) hip.position.y -= 0.08;
    plant.update(true, 1 / 60);
    const lifted = character.position.y;
    plant.update(false, 1 / 60);
    expect(character.position.y).toBeLessThan(lifted);
    expect(character.position.y).toBeGreaterThan(lifted / 2);
    for (let tick = 0; tick < 60; tick += 1) plant.update(false, 1 / 60);
    expect(character.position.y).toBeCloseTo(0, 3);
  });
});

describe('boxmanClipStands', () => {
  it('is so of walking and standing, and not of the air or a seat', () => {
    for (const clip of ['idle', 'run', 'sprint', 'stop', 'open_door_standing_left'] as const) expect(boxmanClipStands(clip)).toBe(true);
    for (const clip of ['falling', 'jump_idle', 'driving', 'sitting', 'sit_down_left'] as const) expect(boxmanClipStands(clip)).toBe(false);
  });
});
