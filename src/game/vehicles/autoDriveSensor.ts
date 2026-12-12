/**
 * What is dead ahead of a vehicle under auto drive, read off the physics world with three
 * short rays across the vehicle's width. Kept out of autoDrive.ts so that stays free of
 * three.js and of the physics world; this only turns a ray hit into the `clearance` the
 * controller brakes for.
 *
 * Along its own line, only things that move or stand in a lane: cars, buses, trains and
 * people. Not props or buildings: a ray along the nose on a bend meets the lamp post or the
 * corner house on its outside, and a car that stops for those and cannot steer until it
 * moves would sit there for good. Breakaway props are knocked aside by a car anyway. The
 * lines beside it, read only to decide whether it can go round, see walls and props too.
 */
import * as THREE from 'three';
import {
  CATEGORY_BUILDINGS, CATEGORY_BUS, CATEGORY_CAR, CATEGORY_PILL, CATEGORY_PROPS, CATEGORY_TRAINS,
} from '@/physics/types';
import type { RigidBody } from '@/physics/rigidBody';
import type { PhysicsWorld } from '@/physics/world';
import {
  obstacleSenseRange, PASS_OFFSET, wantsSideProbes, type AutoDriveState, type AutopilotPose,
} from './autoDrive';

/** Metres along the side lines: far enough to see past a bus and room to come back in. */
const SIDE_RANGE = 32;

export const OBSTACLES = CATEGORY_CAR | CATEGORY_BUS | CATEGORY_TRAINS | CATEGORY_PILL;
/** Beside the route, where the car would go to pass, the walls and the street furniture
 * count too: that line is not the road the route was planned along. */
export const PASS_OBSTACLES = OBSTACLES | CATEGORY_BUILDINGS | CATEGORY_PROPS;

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
  /** Metres to the left (negative: right) to read along instead of the vehicle's own line. */
  lateral?: number;
}

/** Metres from the nose to the nearest obstacle within `range`, or null for a clear road.
 * `ignore` is the vehicle's own body, which its rays start inside the collider of. */
export function senseClearance(
  physics: PhysicsWorld,
  body: SensorBody,
  range: number,
  ignore: RigidBody | null,
  mask = OBSTACLES,
): number | null {
  const sin = Math.sin(body.heading);
  const cos = Math.cos(body.heading);
  direction.set(sin, 0, cos);
  let nearest: number | null = null;
  const lateral = body.lateral ?? 0;
  for (const edge of [0, -body.halfWidth, body.halfWidth]) {
    const side = lateral + edge;
    // (cos h, 0, -sin h) is the nose's left, as everywhere: +h turns left.
    origin.set(
      body.x + sin * body.noseOffset + cos * side,
      body.y,
      body.z + cos * body.noseOffset - sin * side,
    );
    const hit = physics.raycast(origin, direction, range, ignore, mask);
    if (hit && (nearest === null || hit.distance < nearest)) nearest = hit.distance;
  }
  return nearest;
}

/** Everything the ground controller reads about what is around it, for this tick: the line
 * ahead always, the lines either side only while it is blocked or going round. */
export function senseForAutoDrive(
  physics: PhysicsWorld,
  state: AutoDriveState,
  body: SensorBody,
  speed: number,
  ignore: RigidBody | null,
): Pick<AutopilotPose, 'clearance' | 'clearanceLeft' | 'clearanceRight'> {
  if (state.kind !== 'ground') return { clearance: null };
  const clearance = senseClearance(physics, body, obstacleSenseRange(speed), ignore);
  if (!wantsSideProbes(state)) return { clearance };
  // From the vehicle, not the route: mid-pass the vehicle is a lane over already, so the
  // line on the side it came from is the route's own, the one it goes back into.
  return {
    clearance,
    clearanceLeft: senseClearance(physics, { ...body, lateral: PASS_OFFSET }, SIDE_RANGE, ignore, PASS_OBSTACLES),
    clearanceRight: senseClearance(physics, { ...body, lateral: -PASS_OFFSET }, SIDE_RANGE, ignore, PASS_OBSTACLES),
  };
}
