import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createTrainCarGeometry, createTrainFleet } from '@/game/vehicles/trainModel';
import { trainSpec, type TrainCarPlacement } from '@/game/vehicles/trainTimetable';

const car = (patch: Partial<TrainCarPlacement> = {}): TrainCarPlacement => ({
  runId: 'run', kind: 'rail', train: 0, car: 0, x: 10, y: 2, z: 20, yaw: 0, pitch: 0, atStop: null, ...patch,
});

describe('createTrainCarGeometry', () => {
  it('builds a car its kind\'s size, standing on the rail heads at its origin', () => {
    for (const kind of ['rail', 'subway', 'light_rail', 'narrow_gauge', 'tram']) {
      const spec = trainSpec(kind);
      const geometry = createTrainCarGeometry(kind);
      geometry.computeBoundingBox();
      const box = geometry.boundingBox!;
      expect(box.max.z - box.min.z).toBeCloseTo(spec.carLength, 1);
      expect(box.max.x - box.min.x).toBeGreaterThan(spec.width - 0.01);
      expect(box.max.x - box.min.x).toBeLessThan(spec.width + 0.1);
      expect(box.max.y).toBeCloseTo(spec.height, 1);
      // Its wheels on the rails: nothing of it below them, nor floating far over them.
      expect(box.min.y).toBeGreaterThanOrEqual(-1e-6);
      expect(box.min.y).toBeLessThan(0.3);
      expect(geometry.getAttribute('color')).toBeDefined();
    }
  });
});

describe('createTrainFleet', () => {
  it('draws one instance per car shown, placed and turned as placed', () => {
    const fleet = createTrainFleet();
    fleet.update([car(), car({ car: 1, z: 42, yaw: Math.PI / 2 }), car({ kind: 'tram', z: 0 })]);
    const rail = fleet.group.getObjectByName('trains:rail') as THREE.InstancedMesh;
    const tram = fleet.group.getObjectByName('trains:tram') as THREE.InstancedMesh;
    expect(rail.count).toBe(2);
    expect(tram.count).toBe(1);
    const matrix = new THREE.Matrix4();
    rail.getMatrixAt(1, matrix);
    const position = new THREE.Vector3().setFromMatrixPosition(matrix);
    expect(position.toArray()).toEqual([10, 2, 42]);
    // Turned a quarter: its length, local z, along world x.
    const along = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
    expect(along.x).toBeCloseTo(1, 6);
    fleet.update([]);
    expect(rail.count).toBe(0);
    fleet.dispose();
  });

  it('tips a car nose up on a climb', () => {
    const fleet = createTrainFleet();
    fleet.update([car({ pitch: 0.1 })]);
    const matrix = new THREE.Matrix4();
    (fleet.group.getObjectByName('trains:rail') as THREE.InstancedMesh).getMatrixAt(0, matrix);
    const along = new THREE.Vector3(0, 0, 1).transformDirection(matrix);
    expect(along.y).toBeCloseTo(Math.sin(0.1), 6);
    fleet.dispose();
  });

  it('grows to hold more cars than it started with', () => {
    const fleet = createTrainFleet(2);
    fleet.update(Array.from({ length: 9 }, (_, index) => car({ car: index, z: index * 22 })));
    expect((fleet.group.getObjectByName('trains:rail') as THREE.InstancedMesh).count).toBe(9);
    fleet.dispose();
  });

  it('lights headlights on lead cars and tail lamps on the last car of each set', () => {
    const fleet = createTrainFleet();
    const last = trainSpec('rail').cars - 1;
    fleet.update([
      car({ car: 0, z: 0 }),
      car({ car: 1, z: -22 }),
      car({ car: last, z: -88 }),
    ]);
    const heads = fleet.group.getObjectByName('trains:rail:headlights') as THREE.InstancedMesh;
    const tails = fleet.group.getObjectByName('trains:rail:taillights') as THREE.InstancedMesh;
    expect(heads.count).toBe(1);
    expect((heads.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(0);
    expect(tails.count).toBe(1);
    expect((tails.material as THREE.MeshStandardMaterial).emissiveIntensity).toBeGreaterThan(0);
    fleet.update([]);
    expect(heads.count).toBe(0);
    expect(tails.count).toBe(0);
    fleet.dispose();
  });
});
