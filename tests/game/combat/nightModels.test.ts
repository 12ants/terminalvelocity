import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { addEnemy, createEnemyDirector, damageEnemy } from '@/game/combat/enemies';
import { createNightModels } from '@/game/combat/nightModels';
import { buildNightShapes, EYE_CORNERS } from '@/game/combat/nightShapes';

describe('the night\'s shapes', () => {
  it('stand on the ground, wound outwards, with eyes jointed as the body is', () => {
    for (const { body, eyes } of Object.values(buildNightShapes()).flat()) {
      const { positions, index } = body;
      let low = Infinity;
      for (let k = 1; k < positions.length; k += 3) low = Math.min(low, positions[k]);
      expect(Math.abs(low)).toBeLessThan(0.05);
      // A closed shape wound outwards has a volume over nothing.
      const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
      let volume = 0;
      for (let k = 0; k < index.length; k += 3) {
        a.fromArray(positions, index[k] * 3);
        b.fromArray(positions, index[k + 1] * 3);
        c.fromArray(positions, index[k + 2] * 3);
        volume += a.dot(b.cross(c)) / 6;
      }
      expect(volume).toBeGreaterThan(0.01);
      expect(eyes.positions.length / 3).toBe(EYE_CORNERS);
      expect(eyes.parts.map(({ name, parent, pivot }) => ({ name, parent, pivot })))
        .toEqual(body.parts.map(({ name, parent, pivot }) => ({ name, parent, pivot })));
    }
  });

  it('are drawn in two meshes however many are up, and in none when none are', () => {
    const models = createNightModels();
    const director = createEnemyDirector();
    const meshes = models.group.children as THREE.Mesh[];
    models.draw(director.enemies, 0);
    expect(meshes.map(({ visible }) => visible)).toEqual([false, false]);
    for (const kind of ['zombie', 'stalker', 'wolf', 'bearman'] as const) addEnemy(director, 5000, 10, 5000, 5000, 0, 0, kind);
    models.draw(director.enemies, 1);
    expect(meshes).toHaveLength(2);
    expect(meshes.every(({ visible }) => visible)).toBe(true);
    const drawn = meshes[0].geometry.drawRange.count;
    const { version } = meshes[0].geometry.getAttribute('color') as THREE.BufferAttribute;
    models.draw(director.enemies, 1.1);
    expect((meshes[0].geometry.getAttribute('color') as THREE.BufferAttribute).version).toBe(version);
    // Hit: white for a moment, which is a new set of colours.
    damageEnemy(director, director.enemies[0], 5, 0, 1, 0, 1.2);
    models.draw(director.enemies, 1.2);
    expect((meshes[0].geometry.getAttribute('color') as THREE.BufferAttribute).version).toBeGreaterThan(version);
    expect(meshes[0].geometry.drawRange.count).toBe(drawn);
    expect([...meshes[0].geometry.getAttribute('position').array].every(Number.isFinite)).toBe(true);
    models.dispose();
  });
});
