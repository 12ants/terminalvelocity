import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BLAST_SQUARES, createBlastModels } from '@/game/combat/blastModels';

describe('explosions as drawn', () => {
  it('cost nothing until there is one, and nothing once it has cleared', () => {
    const models = createBlastModels();
    const camera = new THREE.PerspectiveCamera();
    expect(models.draw(0, camera)).toBe(0);
    expect(models.mesh.visible).toBe(false);
    models.addBlast(new THREE.Vector3(1, 0, 2), 7, 10);
    expect(models.draw(10.05, camera)).toBeGreaterThan(20);
    expect(models.mesh.visible).toBe(true);
    expect(models.draw(14, camera)).toBe(0);
    expect(models.mesh.visible).toBe(false);
    models.dispose();
  });

  it('are the same for the same moment, however it was come to', () => {
    const models = createBlastModels();
    const camera = new THREE.PerspectiveCamera();
    models.addBlast(new THREE.Vector3(), 7, 0);
    const at = () => { models.draw(0.4, camera); return Array.from(models.mesh.geometry.attributes.position.array); };
    const first = at();
    models.draw(0.9, camera);
    expect(at()).toEqual(first);
    models.dispose();
  });

  it('never write past their buffer', () => {
    const models = createBlastModels();
    for (let i = 0; i < 20; i += 1) models.addBlast(new THREE.Vector3(i, 0, 0), 7, 0);
    for (let i = 0; i < 300; i += 1) models.addTrail(new THREE.Vector3(i, 0, 0), new THREE.Vector3(), 0.4, 0);
    expect(models.draw(0.05, new THREE.PerspectiveCamera())).toBeLessThanOrEqual(BLAST_SQUARES);
    models.dispose();
  });
});
