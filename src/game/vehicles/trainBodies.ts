/**
 * Trains are solid: every car near the player has a physics body, carried to where the
 * timetable puts the car each tick (trainTimetable.ts), as the bus is carried along its route.
 *
 * Each body is a box the car's size, standing on its rail heads. It is dynamic, so a car or
 * a prop it meets feels a forty-tonne car's momentum. But it is never moved by the solver:
 * its pose is overwritten every tick, and its velocity is the movement that pose implies.
 * It is in its own category, CATEGORY_TRAINS, which the walker's movement is resolved
 * against as against a wall, so a train passing shoves a walker aside.
 *
 * Bodies are kept per car while it is near and reused by kind, so a car keeps one body as
 * it moves. A body not needed is parked far under the world: a body cannot be switched off,
 * and one left where its car last was would be an invisible wall on the track.
 */
import * as THREE from 'three';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { box, CATEGORY_ALL, CATEGORY_BUILDINGS, CATEGORY_TRAINS, collider } from '@/physics/types';
import type { PhysicsWorld } from '@/physics/world';
import { trainSpec, type TrainCarPlacement } from './trainTimetable';

/** Cars within this of the player have a body: far enough that nothing reaches one without
 * it, near enough that a central snapshot's dozens of trains are not all simulated. */
export const TRAIN_BODY_REACH = 150;
/** A car's weight: an empty commuter coach is about this. */
const CAR_MASS = 40_000;
/** A body moved further than this in one tick has been handed to another car, or the
 * train has jumped: it is given no velocity for the move, or it would fling what it met. */
const TELEPORT = 10;
const PARKED = new THREE.Vector3(0, -1_000, 0);

export interface TrainBodies {
  /** Puts a body on each of `cars` within TRAIN_BODY_REACH of `near`, `dt` seconds after the
   * last update, and parks the rest. */
  update(cars: readonly TrainCarPlacement[], near: { x: number; z: number }, dt: number): void;
  /** The bodies on cars now. */
  bodies(): RigidBody[];
  dispose(): void;
}

interface Held {
  body: RigidBody;
  kind: string;
  previous: THREE.Vector3;
}

export function createTrainBodies(physics: PhysicsWorld): TrainBodies {
  const active = new Map<string, Held>();
  const free = new Map<string, Held[]>();
  const all: Held[] = [];
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  let made = 0;

  const take = (kind: string): Held => {
    const spare = free.get(kind)?.pop();
    if (spare) return spare;
    const spec = trainSpec(kind);
    const body = createBody({
      id: `train:${kind}:${made}`,
      mass: CAR_MASS,
      position: PARKED.clone(),
      colliders: [collider(box(spec.width / 2, spec.height / 2, spec.carLength / 2), new THREE.Vector3(0, spec.height / 2, 0))],
      friction: 0.6,
      restitution: 0.05,
      neverSleep: true,
      userData: {
        kind: 'train',
        // Carried, not solved: the walker's movement resolves against it (characterController).
        carried: true,
        category: CATEGORY_TRAINS,
        // Not buildings, as the bus: a carried body fighting a wall's static frame every tick
        // it brushes one is what destabilised the solver.
        mask: CATEGORY_ALL & ~CATEGORY_BUILDINGS,
      },
    });
    made += 1;
    physics.addBody(body);
    const held = { body, kind, previous: PARKED.clone() };
    all.push(held);
    return held;
  };

  const park = (held: Held) => {
    held.body.position.copy(PARKED);
    held.body.linearVelocity.set(0, 0, 0);
    held.previous.copy(PARKED);
    delete held.body.userData.trainCar;
    updateBodyDerived(held.body);
  };

  const used = new Set<string>();
  return {
    update(cars, near, dt) {
      used.clear();
      for (const car of cars) {
        if (Math.hypot(car.x - near.x, car.z - near.z) > TRAIN_BODY_REACH) continue;
        const key = `${car.runId}:${car.train}:${car.car}`;
        let held = active.get(key);
        if (!held) {
          held = take(car.kind);
          active.set(key, held);
        }
        used.add(key);
        const { body, previous } = held;
        const moved = Math.hypot(car.x - previous.x, car.z - previous.z);
        if (moved > TELEPORT || !(dt > 0)) body.linearVelocity.set(0, 0, 0);
        else body.linearVelocity.set((car.x - previous.x) / dt, (car.y - previous.y) / dt, (car.z - previous.z) / dt);
        body.position.set(car.x, car.y, car.z);
        euler.set(-car.pitch, car.yaw, 0, 'YXZ');
        body.quaternion.setFromEuler(euler);
        body.userData.trainCar = key;
        previous.set(car.x, car.y, car.z);
        updateBodyDerived(body);
      }
      for (const [key, held] of active) {
        if (used.has(key)) continue;
        active.delete(key);
        park(held);
        const spares = free.get(held.kind) ?? [];
        spares.push(held);
        free.set(held.kind, spares);
      }
    },
    bodies: () => [...active.values()].map((held) => held.body),
    dispose() {
      for (const held of all) physics.removeBody(held.body);
      all.length = 0;
      active.clear();
      free.clear();
    },
  };
}
