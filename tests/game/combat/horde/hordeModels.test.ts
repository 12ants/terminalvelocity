import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { bakeHorde, CLIPS, FRAME_ROWS } from '@/game/combat/horde/hordeBake';
import { createHordeField } from '@/game/combat/horde/hordeField';
import { createHorde, HORDE } from '@/game/combat/horde/hordeMind';
import { createHordeModels } from '@/game/combat/horde/hordeModels';

describe('the baked zombie', () => {
  it('fits in a texture any phone takes, and the lean one has at most half the corners', () => {
    const full = bakeHorde(false);
    const lean = bakeHorde(true);
    expect(full.corners).toBeLessThanOrEqual(2048);
    expect(lean.corners).toBeLessThan(full.corners / 2);
    for (const { index, corners, poses } of [full, lean]) {
      expect(Math.max(...index)).toBe(corners - 1);
      expect(poses.image.height).toBe(FRAME_ROWS);
    }
  });

  it('keeps its feet about the ground while it runs, and its limbs on', () => {
    const { poses, corners } = bakeHorde(true);
    const data = poses.image.data as unknown as Uint16Array;
    for (let frame = 0; frame < CLIPS.run.count; frame += 1) {
      let low = Infinity;
      let high = -Infinity;
      for (let c = 0; c < corners; c += 1) {
        const y = THREE.DataUtils.fromHalfFloat(data[((CLIPS.run.from + frame) * corners + c) * 4 + 1]);
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
      expect(Math.abs(low)).toBeLessThan(0.06);
      expect(high).toBeGreaterThan(1.3);
      expect(high).toBeLessThan(2.1);
    }
  });
});

describe('the horde on screen', () => {
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 500);
  camera.position.set(0, 2, 0);
  camera.lookAt(0, 2, 10);
  camera.updateMatrixWorld();

  it('is three draws at most however many there are, and none for those out of sight', () => {
    const models = createHordeModels();
    const meshes = models.group.children as THREE.Mesh[];
    expect(meshes).toHaveLength(3);
    const horde = createHorde(createHordeField());
    models.draw(horde.zombies, 0, camera);
    expect(meshes.some(({ visible }) => visible)).toBe(false);
    for (let k = 0; k < HORDE.size; k += 1) horde.add((k % 20) - 10, 0, 20 + k / 20, 0, 0.5);
    for (let k = 0; k < 50; k += 1) horde.add(0, 0, -10 - k / 10, 0, 0.5);
    // Baked a few poses at a time.
    for (let k = 0; k < 60; k += 1) models.draw(horde.zombies, 1, camera);
    const drawn = () => meshes.slice(0, 2).reduce((sum, { geometry }) => sum + (geometry as THREE.InstancedBufferGeometry).instanceCount, 0);
    expect(drawn()).toBeGreaterThan(200);
    expect(drawn()).toBeLessThanOrEqual(HORDE.size);
    horde.clear(1);
    models.draw(horde.zombies, 1, camera);
    expect(meshes.some(({ visible }) => visible)).toBe(false);
    models.dispose();
  });
});
