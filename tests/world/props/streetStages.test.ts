/**
 * The street stages of a world build, as wired together in threeWorld: which placements
 * survive the per-snapshot caps, and how generated furniture is turned. Kept apart from
 * threeWorld.test.ts, which is already the largest test file, because these exercise the
 * placement generators through the build rather than the scene builder itself.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createThreeWorld } from '@/world/threeWorld';
import { DEFAULT_RENDER_OPTIONS, RENDER_QUALITY } from '@/world/render/renderOptions';
import type { WorldData, WorldRoad } from '@/world/types';

function emptyWorld(): WorldData {
  return { source: 'maplibre', roads: [], water: [], parks: [], labels: [], objects: [], buildings: [] };
}

function instancePositions(mesh: THREE.InstancedMesh): THREE.Vector3[] {
  const matrix = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, index) => {
    mesh.getMatrixAt(index, matrix);
    return new THREE.Vector3().setFromMatrixPosition(matrix);
  });
}

/** Every instance named `name`, across the 128 m cells lamps and trees are drawn in. */
function instancePositionsNamed(scene: THREE.Object3D, name: string): THREE.Vector3[] {
  const meshes: THREE.InstancedMesh[] = [];
  scene.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name === name) meshes.push(object);
  });
  return meshes.flatMap(instancePositions);
}

describe('street stages in a world build', () => {
  it('spends the lamp budget on the street the player is on, not the roads listed first', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    world.setRenderOptions({ ...DEFAULT_RENDER_OPTIONS, quality: 'performance' });
    const data = emptyWorld();
    // Twenty-four non-overlapping streets 16-160m out on both sides of z=0, every one
    // listed ahead of the street at the anchor, producing more lamps in range than the
    // performance tier draws.
    for (let index = 0; index < 12; index += 1) {
      const z = 20 + index * 12;
      for (const sign of [1, -1]) {
        const points = Array.from({ length: 19 }, (_, step) => ({ x: -180 + step * 20, z: sign * z }));
        data.roads.push({ id: `far-${sign > 0 ? 'n' : 's'}-${index}`, kind: 'minor', width: 6, points });
      }
    }
    const here: WorldRoad = { id: 'here', kind: 'minor', width: 6, points: [{ x: -100, z: 0 }, { x: 100, z: 0 }] };
    data.roads.push(here);
    world.replace(data);

    const lamps = instancePositionsNamed(scene, 'world:street-lights:poles');
    expect(lamps.length).toBe(RENDER_QUALITY.performance.streetLightInstances);
    // The street at the anchor is lit along its whole length...
    expect(lamps.filter((lamp) => Math.abs(lamp.z) < 10).length).toBeGreaterThanOrEqual(4);
    // ...and nothing beyond the building draw distance took a slot.
    for (const lamp of lamps) {
      expect(Math.hypot(lamp.x, lamp.z)).toBeLessThanOrEqual(RENDER_QUALITY.performance.buildingDistance + 1e-6);
    }
  });

  it('turns generated benches to face their street, mesh and collision frame alike', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = emptyWorld();
    data.roads.push({ id: 'avenue', kind: 'minor', width: 6, points: [{ x: 0, z: -300 }, { x: 0, z: 300 }] });
    world.replace(data);

    const seats = scene.getObjectByName('world:objects:bench') as THREE.InstancedMesh;
    expect(seats).toBeInstanceOf(THREE.InstancedMesh);
    expect(seats.count).toBeGreaterThan(0);
    const matrix = new THREE.Matrix4();
    const front = new THREE.Vector3();
    const position = new THREE.Vector3();
    for (let index = 0; index < seats.count; index += 1) {
      seats.getMatrixAt(index, matrix);
      position.setFromMatrixPosition(matrix);
      // Local +Z (the seat's front) in world space faces back across the street.
      front.set(0, 0, 1).transformDirection(matrix);
      expect(Math.abs(front.z)).toBeLessThan(1e-6);
      expect(Math.sign(front.x)).toBe(-Math.sign(position.x));
    }

    const benches = world.getProps().filter((prop) => prop.kind === 'bench');
    expect(benches.length).toBeGreaterThan(0);
    for (const bench of benches) {
      expect(Math.abs(Math.abs(bench.yaw) - Math.PI / 2)).toBeLessThan(1e-9);
    }
  });

  it('keeps shelters off a bridge and out of the water beside a shore road', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = emptyWorld();
    data.roads.push(
      { id: 'shore', kind: 'primary', width: 14, points: [{ x: -700, z: 0 }, { x: 300, z: 0 }] },
      {
        id: 'span', kind: 'primary', width: 14, structure: 'bridge', layer: 1,
        points: [{ x: -700, z: -200 }, { x: 300, z: -200 }],
      },
    );
    // Open water from a metre past the shore road's north kerb. The bridge crosses only a
    // narrow channel, so nearly all of its verge is dry land: water alone would accept a
    // shelter there, and only the bridge rule keeps one off the span.
    data.water.push({
      id: 'bay', kind: 'water',
      rings: [[{ x: -800, z: 8 }, { x: 400, z: 8 }, { x: 400, z: 300 }, { x: -800, z: 300 }]],
    }, {
      id: 'channel', kind: 'water',
      rings: [[{ x: -30, z: -400 }, { x: 30, z: -400 }, { x: 30, z: -120 }, { x: -30, z: -120 }]],
    });
    world.replace(data);

    const shelters = world.getProps().filter((prop) => prop.kind === 'bus-stop');
    expect(shelters.length).toBeGreaterThan(0);
    for (const shelter of shelters) {
      // Only the dry kerb of the shore road: south of it, and well north of the channel.
      expect(shelter.position.z).toBeLessThan(0);
      expect(shelter.position.z).toBeGreaterThan(-100);
    }
  });

  it('dissolves lights, trees and street props in with lodFade like near buildings', () => {
    const scene = new THREE.Scene();
    const world = createThreeWorld(scene);
    const data = emptyWorld();
    data.roads.push({ id: 'street', kind: 'minor', width: 6, points: [{ x: -200, z: 0 }, { x: 200, z: 0 }] });
    data.parks.push({
      id: 'wood', kind: 'wood',
      rings: [[{ x: -80, z: 20 }, { x: 80, z: 20 }, { x: 80, z: 120 }, { x: -80, z: 120 }]],
    }, {
      id: 'park', kind: 'park',
      rings: [[{ x: -120, z: -120 }, { x: 120, z: -120 }, { x: 120, z: -20 }, { x: -120, z: -20 }]],
    });
    world.replace(data);

    for (const name of ['world:street-lights:poles', 'world:trees:trunks', 'world:objects:bench']) {
      const mesh = scene.getObjectByName(name) as THREE.InstancedMesh;
      expect(mesh, name).toBeInstanceOf(THREE.InstancedMesh);
      const material = mesh.material as THREE.Material;
      expect(material.customProgramCacheKey(), name).toContain('lodFade');
    }
    // A wood's trees are the same near and far: dissolved, one would only leave a hole.
    const wood = scene.getObjectByName('world:trees:low-cone') as THREE.InstancedMesh;
    expect((wood.material as THREE.Material).customProgramCacheKey()).not.toContain('lodFade');
  });
});
