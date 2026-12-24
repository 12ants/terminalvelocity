import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { gltfLoader } from '@/game/gltfLoaders';
import { createTrafficVehicle, placeGtaVehicle, stepGtaVehicle, syncGtaVehicle } from '@/game/vehicles/gtaVehicles';
import { prepareTrafficModel, STREET_MODELS, TRAFFIC_MODELS } from '@/game/vehicles/trafficVehicles';
import { createPhysicsWorld } from '@/physics/world';

const STEP = 1 / 60;
/** Close, crossed humps up to 0.44 m high: rougher than any ground the game builds. */
const humps = (x: number, z: number) => (z > 6 ? 0.22 * (Math.sin(z * 2.1) + Math.sin(x * 2.4 + z)) : 0);

async function load(file: string): Promise<THREE.Object3D> {
  const bytes = readFileSync(`src/assets/models/vehicles/${file}`);
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return new Promise((resolve, reject) => gltfLoader().parse(buffer, '', (gltf) => resolve(gltf.scene), reject));
}

/** Twelve seconds of full throttle straight ahead: how far it got, and its worst lean. */
function drive(root: THREE.Object3D, modelIndex: number) {
  const world = createPhysicsWorld();
  world.setGroundHeight(humps);
  const model = TRAFFIC_MODELS[modelIndex];
  const prepared = prepareTrafficModel(root.clone(true), model);
  const vehicle = createTrafficVehicle(prepared.scene, 'car', prepared.metadata, prepared.visualWheels, model.file);
  placeGtaVehicle(vehicle, 0, 0, 0, 0);
  world.addBody(vehicle.body);
  world.addVehicle(vehicle.gear!);
  let upright = 1;
  for (let tick = 0; tick < 12 / STEP; tick += 1) {
    stepGtaVehicle(vehicle, { forward: 1, turn: 0, boost: false, brake: false, climb: 0 }, 9.81, STEP);
    world.step(STEP);
    syncGtaVehicle(vehicle, STEP);
    upright = Math.min(upright, new THREE.Vector3(0, 1, 0).applyQuaternion(vehicle.body.quaternion).y);
  }
  return { distance: vehicle.body.position.z, upright };
}

describe('the street cars on rough ground', () => {
  beforeAll(() => {
    // jsdom loads no images, and a parse waits for its textures.
    vi.spyOn(THREE.ImageLoader.prototype, 'load').mockImplementation((_url, _onLoad, _onProgress, onError) => {
      queueMicrotask(() => onError?.(new Error('no images here')));
      return document.createElement('img');
    });
  });

  it.each(STREET_MODELS.map((index) => [TRAFFIC_MODELS[index].file, index] as const))(
    '%s keeps going over humps, on its wheels', async (file, index) => {
      const { distance, upright } = drive(await load(file), index);
      // On one ray a wheel and a hull down to the sills they beached within 15 m or so.
      expect(distance).toBeGreaterThan(28);
      expect(upright).toBeGreaterThan(0.8);
    },
  );
});
