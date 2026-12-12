/**
 * What is dead ahead of a vehicle under auto drive, read off the physics world with three
 * short rays across the vehicle's width. Kept out of autoDrive.ts so that stays free of
 * three.js and of the physics world; this only turns a ray hit into the `clearance` the
 * controller brakes for.
 *
 * Only things that move or stand in a lane: cars, buses, trains and people. Not props or
 * buildings: a ray along the nose on a bend meets the lamp post or the corner house on its
 * outside, and a car that stops for those and cannot steer until it moves would sit there
 * for good. Breakaway props are knocked aside by a car anyway.
 */
import * as THREE from 'three';
import { CATEGORY_BUS, CATEGORY_CAR, CATEGORY_PILL, CATEGORY_TRAINS } from '@/physics/types';
import type { RigidBody } from '@/physics/rigidBody';
import type { PhysicsWorld } from '@/physics/world';

const OBSTACLES = CATEGORY_CAR | CATEGORY_BUS | CATEGORY_TRAINS | CATEGORY_PILL;

const origin = new THREE.Vector3();
const direction = new THREE.Vector3();

export interface SensorBody {
  x: number;
  /** Height the rays leave at: high enough to clear the kerb, low enough to hit a bumper. */
  y: number;
  z: number;
  /** Radians, (sin h, cos h). */
  heading: number;
  /** Metres from the body's centre to its nose. */
  noseOffset: number;
  /** Half the width to cover, metres. */
  halfWidth: number;
}

/** Metres from the nose to the nearest obstacle within `range`, or null for a clear road.
 * `ignore` is the vehicle's own body, which its rays start inside the collider of. */
export function senseClearance(
  physics: PhysicsWorld,
  body: SensorBody,
  range: number,
  ignore: RigidBody | null,
): number | null {
  const sin = Math.sin(body.heading);
  const cos = Math.cos(body.heading);
  direction.set(sin, 0, cos);
  let nearest: number | null = null;
  for (const side of [0, -body.halfWidth, body.halfWidth]) {
    // (cos h, 0, -sin h) is the nose's left, as everywhere: +h turns left.
    origin.set(
      body.x + sin * body.noseOffset + cos * side,
      body.y,
      body.z + cos * body.noseOffset - sin * side,
    );
    const hit = physics.raycast(origin, direction, range, ignore, OBSTACLES);
    if (hit && (nearest === null || hit.distance < nearest)) nearest = hit.distance;
  }
  return nearest;
}
