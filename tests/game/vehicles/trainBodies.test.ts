import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createTrainBodies, TRAIN_BODY_REACH } from '@/game/vehicles/trainBodies';
import { trainSpec, type TrainCarPlacement } from '@/game/vehicles/trainTimetable';
import { resolveCharacterMovement } from '@/physics/characterController';
import { createBody } from '@/physics/rigidBody';
import { box, CATEGORY_BUILDINGS, CATEGORY_PROPS, CATEGORY_TRAINS, collider } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';

const car = (patch: Partial<TrainCarPlacement> = {}): TrainCarPlacement => ({
  runId: 'run', kind: 'rail', train: 0, car: 0, x: 0, y: 0.4, z: 0, yaw: 0, pitch: 0, atStop: null, ...patch,
});
const near = { x: 0, z: 0 };

describe('createTrainBodies', () => {
  it('gives each car near the player a body of its size, where the car is', () => {
    const physics = createPhysicsWorld();
    const bodies = createTrainBodies(physics);
    bodies.update([car({ z: 10 }), car({ car: 1, z: 32, yaw: 0.3 }), car({ kind: 'tram', runId: 'tram', x: 40 })], near, 1 / 60);
    const placed = bodies.bodies();
    expect(placed).toHaveLength(3);
    const first = placed.find((body) => body.userData.trainCar === 'run:0:0')!;
    expect(first.position.z).toBeCloseTo(10, 6);
    expect(first.userData.category).toBe(CATEGORY_TRAINS);
    const spec = trainSpec('rail');
    const aabb = first.aabb;
    expect(aabb.max.z - aabb.min.z).toBeCloseTo(spec.carLength, 1);
    expect(aabb.max.x - aabb.min.x).toBeCloseTo(spec.width, 1);
    // Standing on its rail heads, its height over them.
    expect(aabb.min.y).toBeCloseTo(0.4, 1);
    expect(aabb.max.y).toBeCloseTo(0.4 + spec.height, 1);
  });

  it('keeps a car\'s body as it moves, moving at the car\'s speed, and parks the rest', () => {
    const physics = createPhysicsWorld();
    const bodies = createTrainBodies(physics);
    bodies.update([car({ z: 0 }), car({ car: 1, z: 22 })], near, 1 / 60);
    const before = bodies.bodies().find((body) => body.userData.trainCar === 'run:0:0')!;
    bodies.update([car({ z: 0.5 })], near, 1 / 60);
    const after = bodies.bodies().find((body) => body.userData.trainCar === 'run:0:0')!;
    expect(after).toBe(before);
    expect(after.linearVelocity.z).toBeCloseTo(30, 6);
    expect(bodies.bodies()).toHaveLength(1);
    // The body that held car 1 is out of the way, far under the world.
    const parked = physics.bodies().filter((body) => body.id.startsWith('train:') && body.position.y < -100);
    expect(parked.length).toBeGreaterThan(0);
  });

  it('gives no body to a car far from the player', () => {
    const physics = createPhysicsWorld();
    const bodies = createTrainBodies(physics);
    bodies.update([car({ z: TRAIN_BODY_REACH + 50 })], near, 1 / 60);
    expect(bodies.bodies()).toHaveLength(0);
  });

  it('shoves a crate on the track out of a train\'s way', () => {
    const physics = createPhysicsWorld();
    physics.setGroundHeight(() => 0);
    const crate = createBody({ id: 'crate', mass: 200, position: new THREE.Vector3(0, 0.5, 30), colliders: [collider(box(0.5, 0.5, 0.5))] });
    physics.addBody(crate);
    const bodies = createTrainBodies(physics);
    const speed = trainSpec('rail').speed;
    for (let step = 0; step < 120; step += 1) {
      bodies.update([car({ z: step * speed / 60 })], near, 1 / 60);
      physics.step(1 / 60);
    }
    // The train's front passed z = 30 within the two seconds; the crate is not inside it.
    const halfWidth = trainSpec('rail').width / 2;
    const moved = Math.hypot(crate.position.x, crate.position.z - 30);
    expect(moved > 1 || Math.abs(crate.position.x) > halfWidth).toBe(true);
  });

  it('stands in a walker\'s way as a wall does', () => {
    const physics = createPhysicsWorld();
    const bodies = createTrainBodies(physics);
    bodies.update([car({ x: 0, z: 0 })], near, 1 / 60);
    const halfWidth = trainSpec('rail').width / 2;
    // Walking at the car's side from 3 m off: stopped at its side, not through it.
    const result = resolveCharacterMovement(physics, 0.4, halfWidth - 0.5, 0, 0.42, 0.85,
      CATEGORY_BUILDINGS | CATEGORY_PROPS | CATEGORY_TRAINS, 0.3, false);
    expect(result.x).toBeGreaterThanOrEqual(halfWidth + 0.42 - 1e-3);
    bodies.dispose();
    expect(physics.bodies().filter((body) => body.id.startsWith('train:'))).toHaveLength(0);
  });
});
