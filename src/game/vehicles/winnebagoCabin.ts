/**
 * The Winnebago's cabin as somewhere to walk: its floor, its doorway, its driver's seat,
 * and the short scripted walks in and out through the side door.
 *
 * Pure, and all of it in the vehicle's body frame in metres: +z is the nose, +x the
 * driver's (left) side, y = 0 the cabin floor (winnebagoModel.ts puts the body origin
 * there). The body is a dynamic one that can be parked on a slope or shunted, so the
 * occupant is kept in this frame and placed in the world from the body's pose each tick;
 * nothing here knows where the vehicle is.
 *
 * The outline was measured off the mesh (a top-down occupancy grid of everything between
 * 0.25m and 1m over the floor), not off a drawing, so it follows this model's furniture.
 */
import * as THREE from 'three';

interface Rect { minX: number; maxX: number; minZ: number; maxZ: number }

/**
 * Where the occupant's centre may be. A union of rectangles already drawn in from the
 * furniture by a slim body's half-width, so resolving is a nearest-point query and the
 * walker slides along whatever it is pressed against. Each overlaps the next, which is
 * what lets the walker pass from one to the other.
 */
export const CABIN_WALKABLE: readonly Rect[] = [
  // Inside the side door, behind the two front seats.
  { minX: -0.95, maxX: -0.02, minZ: 1.6, maxZ: 2.1 },
  // The corridor, between the galley and the wardrobe.
  { minX: -0.28, maxX: 0.02, minZ: -1.75, maxZ: 1.7 },
  // Wider past the galley, where the left wall is the two cupboard doors.
  { minX: -0.28, maxX: 0.15, minZ: -1.75, maxZ: 0.15 },
  // Through the sliding door.
  { minX: -0.2, maxX: 0.2, minZ: -2.06, maxZ: -1.6 },
  // Across the foot of the bed.
  { minX: -0.95, maxX: 0.95, minZ: -2.1, maxZ: -2.0 },
  // Down either side of it.
  { minX: 0.9, maxX: 0.95, minZ: -3.4, maxZ: -2.0 },
  { minX: -0.95, maxX: -0.9, minZ: -3.4, maxZ: -2.0 },
];

/** The nearest walkable point to (x, z): itself when it already is one. */
export function resolveCabinPosition(x: number, z: number): { x: number; z: number } {
  let best = { x, z };
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const rect of CABIN_WALKABLE) {
    const cx = THREE.MathUtils.clamp(x, rect.minX, rect.maxX);
    const cz = THREE.MathUtils.clamp(z, rect.minZ, rect.maxZ);
    const distance = (cx - x) ** 2 + (cz - z) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = { x: cx, z: cz };
    }
  }
  return best;
}

/** On the ground outside the side door, clear of its swing, and just inside it. */
export const CABIN_DOOR_OUTSIDE = { x: -1.95, z: 1.9 } as const;
export const CABIN_DOOR_INSIDE = { x: -0.9, z: 1.9 } as const;
/** How near the outside spot a walker has to be for E to mean this door, metres. A step
 * or so out from the sill rather than on it; not much further, since the walk to the door
 * (beginStepIn) is a straight line that would cut through the cab's corner from in front. */
export const CABIN_DOOR_REACH = 2.6;

/**
 * Standing behind the driver's seat, and sat in it. The cab is on a platform over the
 * front wheels, 0.36m up, and the seat's cushion is at 0.70m. A seated boxman's origin is
 * its hips, a little over the cushion (the sedan's seat marker is the same 0.2m over its
 * own), and towards the back of it.
 */
export const CABIN_SEAT_STAND = { x: -0.02, z: 2.1 } as const;
export const DRIVER_SEAT = { x: 0.75, y: 0.88, z: 2.68 } as const;

/** How near the door or the seat E acts on it, metres. More than half the 0.9m between the
 * two spots, so between them the nearer one answers (cabinAction) and almost nowhere in
 * the space behind the front seats is E for nothing; a step down the corridor, no more. */
const CABIN_ACTION_REACH = 0.6;

export type CabinAction = 'exit' | 'sit' | null;

/** What E does for an occupant standing at (x, z): the nearer of the seat and the door. */
export function cabinAction(x: number, z: number): CabinAction {
  const toSeat = Math.hypot(x - CABIN_SEAT_STAND.x, z - CABIN_SEAT_STAND.z);
  const toDoor = Math.hypot(x - CABIN_DOOR_INSIDE.x, z - CABIN_DOOR_INSIDE.z);
  if (Math.min(toSeat, toDoor) > CABIN_ACTION_REACH) return null;
  return toSeat <= toDoor ? 'sit' : 'exit';
}

/**
 * The three interior doors by the name of the node the clip moves, and the spot on the
 * floor each is opened from. The first two are cupboard doors in the corridor's left
 * wall; the third slides across the way into the bedroom.
 */
export const INTERIOR_DOORS: readonly { node: string; x: number; z: number; reach: number }[] = [
  { node: 'Cylinder009', x: 0.1, z: -0.3, reach: 0.7 },
  { node: 'Object004', x: 0.1, z: -1.2, reach: 0.7 },
  { node: 'Cylinder010', x: 0, z: -1.75, reach: 1.1 },
];

/** How open each interior door wants to be, 0 or 1, for an occupant at (x, z). */
export function interiorDoorTargets(x: number, z: number): number[] {
  return INTERIOR_DOORS.map((door) => (Math.hypot(x - door.x, z - door.z) <= door.reach ? 1 : 0));
}

/** The pace of the scripted walks, m/s, and how long the step through the door takes. */
const SCRIPT_PACE = 1.5;
const DOOR_STEP_SECONDS = 0.9;
/** How long the walker stands at the door while it swings, seconds. */
const DOOR_WAIT_SECONDS = 0.45;
/** How fast a scripted walker turns to face where it is going, rad/s. */
const SCRIPT_TURN_RATE = 9;

interface Leg {
  from: THREE.Vector3;
  to: THREE.Vector3;
  duration: number;
  /** The step between the ground and the floor: taken at the sill, not spread over the walk. */
  step: boolean;
}

export interface CabinOccupant {
  /** 'outside' is the end of stepping out: the caller sets the walker down and lets go. */
  phase: 'steppingIn' | 'walking' | 'steppingOut' | 'outside';
  /** Feet, in the body frame. */
  position: THREE.Vector3;
  /** Facing, as a yaw in the body frame: 0 looks at the nose, +pi/2 at the left wall. */
  heading: number;
  /** 0 shut, 1 open: what the side door is asked to be. */
  doorTarget: number;
  /** Metres per second over the floor this tick, for the gait. */
  speed: number;
  legs: Leg[];
  leg: number;
  elapsed: number;
}

function leg(from: THREE.Vector3, to: THREE.Vector3, step: boolean, seconds?: number): Leg {
  return { from: from.clone(), to: to.clone(), duration: seconds ?? Math.max(0.1, from.distanceTo(to) / SCRIPT_PACE), step };
}

/**
 * Starts the walk in from wherever the walker stands, `start` in the body frame: up to
 * the door as it opens, a beat while it swings, then up over the sill.
 */
export function beginStepIn(start: THREE.Vector3, heading: number): CabinOccupant {
  const outside = new THREE.Vector3(CABIN_DOOR_OUTSIDE.x, start.y, CABIN_DOOR_OUTSIDE.z);
  const inside = new THREE.Vector3(CABIN_DOOR_INSIDE.x, 0, CABIN_DOOR_INSIDE.z);
  return {
    phase: 'steppingIn', position: start.clone(), heading, doorTarget: 1, speed: 0,
    legs: [leg(start, outside, false), leg(outside, outside, false, DOOR_WAIT_SECONDS), leg(outside, inside, true, DOOR_STEP_SECONDS)],
    leg: 0, elapsed: 0,
  };
}

/** Starts the walk out: to the door as it opens, then down over the sill to `groundY`,
 * the ground beside the door in the body frame. Only from walking. */
export function beginStepOut(occupant: CabinOccupant, groundY: number): boolean {
  if (occupant.phase !== 'walking') return false;
  const inside = new THREE.Vector3(CABIN_DOOR_INSIDE.x, 0, CABIN_DOOR_INSIDE.z);
  const outside = new THREE.Vector3(CABIN_DOOR_OUTSIDE.x, groundY, CABIN_DOOR_OUTSIDE.z);
  occupant.phase = 'steppingOut';
  occupant.doorTarget = 1;
  // The beat for the door is spent walking to it; from right at it, it is spent standing.
  const approach = leg(occupant.position, inside, false);
  approach.duration = Math.max(approach.duration, DOOR_WAIT_SECONDS);
  occupant.legs = [approach, leg(inside, outside, true, DOOR_STEP_SECONDS)];
  occupant.leg = 0;
  occupant.elapsed = 0;
  return true;
}

/** An occupant already standing in the cabin at `position`: up from the driver's seat. */
export function standingOccupant(position: THREE.Vector3, heading: number): CabinOccupant {
  const resolved = resolveCabinPosition(position.x, position.z);
  return {
    phase: 'walking', position: new THREE.Vector3(resolved.x, 0, resolved.z), heading, doorTarget: 0, speed: 0,
    legs: [], leg: 0, elapsed: 0,
  };
}

function turnToward(heading: number, target: number, dt: number): number {
  const error = Math.atan2(Math.sin(target - heading), Math.cos(target - heading));
  const reach = SCRIPT_TURN_RATE * dt;
  return heading + THREE.MathUtils.clamp(error, -reach, reach);
}

/** One tick of a scripted walk. Does nothing while walking freely or once outside. */
export function stepCabinScript(occupant: CabinOccupant, dt: number): void {
  occupant.speed = 0;
  if (occupant.phase !== 'steppingIn' && occupant.phase !== 'steppingOut') return;
  let remaining = Math.max(0, dt);
  while (remaining > 1e-8 && occupant.leg < occupant.legs.length) {
    const current = occupant.legs[occupant.leg];
    const consumed = Math.min(remaining, current.duration - occupant.elapsed);
    occupant.elapsed += consumed;
    remaining -= consumed;
    const t = Math.min(1, occupant.elapsed / current.duration);
    occupant.position.lerpVectors(current.from, current.to, t);
    if (current.step) {
      // All of the height in the middle third, where the foot is over the sill.
      occupant.position.y = THREE.MathUtils.lerp(current.from.y, current.to.y, THREE.MathUtils.smoothstep(t, 0.3, 0.7));
    }
    const dx = current.to.x - current.from.x;
    const dz = current.to.z - current.from.z;
    const length = Math.hypot(dx, dz);
    if (length > 1e-4) {
      occupant.heading = turnToward(occupant.heading, Math.atan2(dx, dz), consumed);
      occupant.speed = length / current.duration;
    } else {
      // Standing at the door: face the vehicle, whichever way the walk up left the body.
      occupant.heading = turnToward(occupant.heading, Math.PI / 2, consumed);
    }
    if (occupant.elapsed < current.duration - 1e-8) return;
    occupant.leg += 1;
    occupant.elapsed = 0;
  }
  if (occupant.leg >= occupant.legs.length) {
    occupant.doorTarget = 0;
    occupant.speed = 0;
    occupant.phase = occupant.phase === 'steppingIn' ? 'walking' : 'outside';
  }
}

/** One tick of walking freely: `distance` metres along `moveHeading`, held to the floor. */
export function walkCabin(occupant: CabinOccupant, heading: number, moveHeading: number, distance: number, dt: number): void {
  if (occupant.phase !== 'walking') return;
  occupant.heading = heading;
  const resolved = resolveCabinPosition(
    occupant.position.x + Math.sin(moveHeading) * distance,
    occupant.position.z + Math.cos(moveHeading) * distance,
  );
  // The pace actually made, so a walker pressed into a corner stops striding.
  occupant.speed = dt > 0 ? Math.hypot(resolved.x - occupant.position.x, resolved.z - occupant.position.z) / dt : 0;
  occupant.position.set(resolved.x, 0, resolved.z);
}

/** The occupant's facing as a rotation in the body frame. */
export function cabinRotation(occupant: CabinOccupant, target = new THREE.Quaternion()): THREE.Quaternion {
  return target.setFromAxisAngle(_up, occupant.heading);
}

const _up = new THREE.Vector3(0, 1, 0);
