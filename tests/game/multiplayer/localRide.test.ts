import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bodyTilt, trafficVariant, vehicleCapacity } from '@/game/multiplayer/localRide';
import { liveriesOf } from '@/game/vehicles/carPaint';
import { TRAFFIC_MODELS, trafficOfVariant } from '@/game/vehicles/trafficVehicles';

describe('localRide', () => {
  it('names an ambient car by its place in the shared model list', () => {
    const index = TRAFFIC_MODELS.findIndex((model) => model.file === 'car_volkswagen_golf.glb');
    expect(trafficVariant({ kind: 'traffic', modelFile: 'car_volkswagen_golf.glb', paint: 0 })).toBe(index);
    expect(trafficVariant({ kind: 'sedan', modelFile: null, paint: 0 })).toBeNull();
    expect(trafficVariant({ kind: 'traffic', modelFile: 'unknown.glb', paint: 0 })).toBeNull();
  });

  it('tells a room the livery too, in a number the protocol lets through', () => {
    for (const [index, model] of TRAFFIC_MODELS.entries()) {
      for (let paint = 0; paint < liveriesOf(model).length; paint += 1) {
        const variant = trafficVariant({ kind: 'traffic', modelFile: model.file, paint })!;
        expect(variant).toBeLessThanOrEqual(255);
        expect(trafficOfVariant(variant)).toEqual({ model: TRAFFIC_MODELS[index], paint });
      }
    }
  });

  it('seats by the length of the ambient car, and by kind for the rest', () => {
    const bus = TRAFFIC_MODELS.findIndex((model) => model.length >= 9);
    expect(vehicleCapacity({ kind: 'sedan', modelFile: null })).toBe(4);
    expect(vehicleCapacity({ kind: 'traffic', modelFile: TRAFFIC_MODELS[bus].file })).toBeGreaterThan(6);
    expect(vehicleCapacity({ kind: 'traffic', modelFile: TRAFFIC_MODELS[0].file })).toBe(4);
  });

  it('reads yaw, pitch and roll in the order the avatars apply them', () => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, 1.1, -0.1, 'YXZ'));
    const { yaw, pitch, roll } = bodyTilt(q);
    expect(yaw).toBeCloseTo(1.1);
    expect(pitch).toBeCloseTo(0.2);
    expect(roll).toBeCloseTo(-0.1);
  });
});
