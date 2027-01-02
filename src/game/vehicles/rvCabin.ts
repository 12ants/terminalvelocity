/**
 * The RV's cabin and roof as somewhere to walk: their floors, the doorway, the driver's
 * seat, what there is to use and where, and the short scripted walks through the side door
 * and up and down the ladder to the hatch.
 *
 * Pure, and all of it in the vehicle's body frame in metres: +z is the nose, +x the
 * driver's (left) side, y = 0 the cabin floor. The body is a dynamic one that can be parked
 * on a slope or shunted, so the occupant is kept in this frame and placed in the world from
 * the body's pose each tick; nothing here knows where the vehicle is.
 *
 * The numbers follow scripts/build-rv.mjs, which builds the furniture. rvModel.test.ts
 * checks that none of it stands where one walks.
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
  // The middle, from the bed to behind the front seats.
  { minX: -0.38, maxX: 0.28, minZ: -2.62, maxZ: 2.55 },
  // To the foot of the ladder.
  { minX: -0.78, maxX: 0.28, minZ: -2.33, maxZ: -2.2 },
  // Inside the side door.
  { minX: -0.95, maxX: 0.28, minZ: 1.92, maxZ: 2.18 },
  // Between the front seats, up to the dashboard.
  { minX: -0.16, maxX: 0.16, minZ: 2.4, maxZ: 3.6 },
];

/** The boards on the roof, over the ground the cabin's floor is. */
export const ROOF_Y = 2.38;
/** The same for the roof: round the open hatch, the sun's panels and the chairs. */
export const ROOF_WALKABLE: readonly Rect[] = [
  { minX: -0.05, maxX: 0.9, minZ: -3.45, maxZ: 2.15 },
  { minX: -0.9, maxX: 0.9, minZ: -3.45, maxZ: -2.95 },
  { minX: -0.9, maxX: 0.9, minZ: -1.65, maxZ: -1.1 },
  { minX: -0.9, maxX: 0.9, minZ: 1.92, maxZ: 2.15 },
];

function nearestOn(rects: readonly Rect[], x: number, z: number): { x: number; z: number } {
  let best = { x, z };
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const rect of rects) {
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

/** The nearest walkable point of the cabin to (x, z): itself when it already is one. */
export function resolveCabinPosition(x: number, z: number): { x: number; z: number } {
  return nearestOn(CABIN_WALKABLE, x, z);
}

export function resolveRoofPosition(x: number, z: number): { x: number; z: number } {
  return nearestOn(ROOF_WALKABLE, x, z);
}

/** On the ground outside the side door, clear of its swing, and just inside it. */
export const CABIN_DOOR_OUTSIDE = { x: -2.05, z: 2.08 } as const;
export const CABIN_DOOR_INSIDE = { x: -0.9, z: 2.08 } as const;
/** How near the outside spot a walker has to be for E to mean this door, metres. A step
 * or so out from the sill rather than on it; not much further, since the walk to the door
 * (beginStepIn) is a straight line that would cut through the cab's corner from in front. */
export const CABIN_DOOR_REACH = 2.6;

/**
 * Standing between the front seats, and sat in the driver's. A seated boxman's origin is its
 * hips, a little over the cushion (the sedan's seat marker is the same 0.2m over its own),
 * and towards the back of it.
 */
export const CABIN_SEAT_STAND = { x: 0, z: 3.05 } as const;
export const DRIVER_SEAT = { x: 0.72, y: 0.68, z: 3.14 } as const;

/** The foot of the ladder, its top, and the boards beside the hatch. */
export const LADDER_FOOT = { x: -0.75, z: -2.3 } as const;
export const HATCH_SIDE = { x: 0, z: -2.3 } as const;

/** The ladder up the tail: the ground behind it, and the boards at its top. */
export const REAR_LADDER_FOOT = { x: 0.8, z: -5.15 } as const;
export const REAR_LADDER_TOP = { x: 0.8, z: -3.35 } as const;
/** How near the foot, over the ground, E means this ladder. */
export const REAR_LADDER_REACH = 1.3;

/** What can be used in the cabin by standing at it. */
export type CabinStation = 'storage' | 'cook' | 'craft';
export type CabinAction = 'exit' | 'sit' | 'television' | 'climbUp' | 'climbDown' | 'climbOff' | CabinStation | null;

const CABIN_SPOTS: readonly { action: Exclude<CabinAction, 'climbDown' | 'climbOff' | null>; x: number; z: number; reach: number }[] = [
  { action: 'exit', ...CABIN_DOOR_INSIDE, reach: 0.65 },
  { action: 'sit', ...CABIN_SEAT_STAND, reach: 0.7 },
  { action: 'television', x: -0.38, z: 1.24, reach: 0.5 },
  { action: 'cook', x: -0.38, z: -0.2, reach: 0.7 },
  { action: 'craft', x: 0.28, z: -0.55, reach: 0.7 },
  { action: 'storage', x: 0.28, z: -2, reach: 0.65 },
  { action: 'climbUp', ...LADDER_FOOT, reach: 0.55 },
];
const HATCH_REACH = 0.7;

/**
 * What E does for an occupant standing at (x, z): the nearest of what is within reach. The
 * stove and the workbench face each other across the aisle, so the side one stands on, or
 * the one faced from the middle of it, decides between the two.
 */
export function cabinAction(occupant: Pick<CabinOccupant, 'position' | 'heading' | 'onRoof'>): CabinAction {
  const { position: { x, z }, heading } = occupant;
  if (occupant.onRoof) {
    if (Math.hypot(x - REAR_LADDER_TOP.x, z - REAR_LADDER_TOP.z) <= HATCH_REACH) return 'climbOff';
    return Math.hypot(x - HATCH_SIDE.x, z - HATCH_SIDE.z) <= HATCH_REACH ? 'climbDown' : null;
  }
  const ahead = { x: x + Math.sin(heading) * FACING_SHARE, z: z + Math.cos(heading) * FACING_SHARE };
  let best: CabinAction = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const spot of CABIN_SPOTS) {
    if (Math.hypot(x - spot.x, z - spot.z) > spot.reach) continue;
    const distance = Math.hypot(ahead.x - spot.x, ahead.z - spot.z);
    if (distance < bestDistance) { bestDistance = distance; best = spot.action; }
  }
  return best;
}
/** How far ahead of the feet the choice above is made from, metres. */
const FACING_SHARE = 0.3;

/** The pace of the scripted walks, m/s, and how long the step through the door takes. */
const SCRIPT_PACE = 1.5;
const DOOR_STEP_SECONDS = 0.9;
/** How long the walker stands at the door while it swings, seconds. */
const DOOR_WAIT_SECONDS = 0.45;
/** Up or down the ladder, m/s, and the wait under the hatch while it opens, seconds. */
const LADDER_PACE = 1.1;
const HATCH_WAIT_SECONDS = 0.5;
/** Past this height, metres, a climber is out of the hatch and the RV is drawn whole. */
const HATCH_OUT_HEIGHT = 1.1;
/** How fast a scripted walker turns to face where it is going, rad/s. */
const SCRIPT_TURN_RATE = 9;

interface Leg {
  from: THREE.Vector3;
  to: THREE.Vector3;
  duration: number;
  /** The step between the ground and the floor: taken at the sill, not spread over the walk. */
  step: boolean;
  /** Which way to face on a leg that goes nowhere across the floor. */
  facing?: number;
}

export interface CabinOccupant {
  /** 'outside' is the end of stepping out: the caller sets the walker down and lets go. */
  phase: 'steppingIn' | 'walking' | 'climbing' | 'steppingOut' | 'outside';
  /** On the roof rather than in the cabin; while climbing, where the climb will end. */
  onRoof: boolean;
  /** Feet, in the body frame. */
  position: THREE.Vector3;
  /** Facing, as a yaw in the body frame: 0 looks at the nose, +pi/2 at the left wall. */
  heading: number;
  /** 0 shut, 1 open: what the side door is asked to be. */
  doorTarget: number;
  /** The same for the hatch. */
  hatchTarget: number;
  /** Metres per second over the floor this tick, for the gait. */
  speed: number;
  legs: Leg[];
  leg: number;
  elapsed: number;
  /** On the ladder up the tail, outside: never drawn cut away. */
  rear?: boolean;
}

/** The legs of the ladder up the tail, from the ground at `groundY` to the roof. */
function rearLegs(groundY: number): Leg[] {
  const foot = new THREE.Vector3(REAR_LADDER_FOOT.x, groundY, REAR_LADDER_FOOT.z);
  const head = new THREE.Vector3(REAR_LADDER_FOOT.x, ROOF_Y, REAR_LADDER_FOOT.z);
  const top = new THREE.Vector3(REAR_LADDER_TOP.x, ROOF_Y, REAR_LADDER_TOP.z);
  return [{ ...leg(foot, head, false, (ROOF_Y - groundY) / LADDER_PACE), facing: 0 }, leg(head, top, false)];
}

/** Up the tail from where the walker stands, `start` in the body frame. */
export function beginRearClimb(start: THREE.Vector3, heading: number): CabinOccupant {
  const [climb, over] = rearLegs(start.y);
  return {
    phase: 'climbing', onRoof: true, rear: true, position: start.clone(), heading, doorTarget: 0, hatchTarget: 0, speed: 0,
    legs: [leg(start, climb.from, false), climb, over], leg: 0, elapsed: 0,
  };
}

/** Down the tail again, to the ground behind at `groundY`. */
export function beginRearDescent(occupant: CabinOccupant, groundY: number): boolean {
  if (occupant.phase !== 'walking' || !occupant.onRoof) return false;
  const [climb, over] = rearLegs(groundY);
  occupant.legs = [leg(occupant.position, over.to, false), leg(over.to, over.from, false), { ...climb, from: climb.to, to: climb.from }];
  occupant.phase = 'climbing';
  occupant.onRoof = false;
  occupant.rear = true;
  occupant.leg = 0;
  occupant.elapsed = 0;
  return true;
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
    phase: 'steppingIn', onRoof: false, position: start.clone(), heading, doorTarget: 1, hatchTarget: 0, speed: 0,
    legs: [leg(start, outside, false), leg(outside, outside, false, DOOR_WAIT_SECONDS), leg(outside, inside, true, DOOR_STEP_SECONDS)],
    leg: 0, elapsed: 0,
  };
}

/** Starts the walk out: to the door as it opens, then down over the sill to `groundY`,
 * the ground beside the door in the body frame. Only from walking. */
export function beginStepOut(occupant: CabinOccupant, groundY: number): boolean {
  if (occupant.phase !== 'walking' || occupant.onRoof) return false;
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

/** Starts the climb through the hatch, up onto the roof or back down. Only from walking. */
export function beginClimb(occupant: CabinOccupant): boolean {
  if (occupant.phase !== 'walking') return false;
  const foot = new THREE.Vector3(LADDER_FOOT.x, 0, LADDER_FOOT.z);
  const top = new THREE.Vector3(LADDER_FOOT.x, ROOF_Y, LADDER_FOOT.z);
  const beside = new THREE.Vector3(HATCH_SIDE.x, ROOF_Y, HATCH_SIDE.z);
  const up = !occupant.onRoof;
  const start = up ? foot : beside;
  // The ladder's rungs are ahead, towards the nose.
  const climb = { ...leg(up ? foot : top, up ? top : foot, false, ROOF_Y / LADDER_PACE), facing: 0 };
  occupant.legs = [
    leg(occupant.position, start, false),
    { ...leg(start, start, false, HATCH_WAIT_SECONDS), facing: up ? 0 : -Math.PI / 2 },
    ...(up ? [climb, leg(top, beside, false)] : [leg(beside, top, false), climb]),
  ];
  occupant.phase = 'climbing';
  occupant.rear = false;
  occupant.onRoof = up;
  occupant.hatchTarget = 1;
  occupant.leg = 0;
  occupant.elapsed = 0;
  return true;
}

/** On the rungs, between the cabin's floor and the roof. */
export function onLadder(occupant: CabinOccupant): boolean {
  return occupant.phase === 'climbing' && occupant.position.y > 0.02 && occupant.position.y < ROOF_Y - 0.02;
}

/** Whether the cabin should be drawn cut away: from in it, not from the doorstep, where the
 * door is to be seen to swing, nor from the roof. */
export function seenCutAway(occupant: CabinOccupant): boolean {
  if (occupant.rear && occupant.phase === 'climbing') return false;
  return (occupant.phase === 'walking' || occupant.phase === 'climbing') && occupant.position.y < HATCH_OUT_HEIGHT;
}

/** An occupant already standing in the cabin at `position`: up from the driver's seat. */
export function standingOccupant(position: THREE.Vector3, heading: number): CabinOccupant {
  const resolved = resolveCabinPosition(position.x, position.z);
  return {
    phase: 'walking', onRoof: false, position: new THREE.Vector3(resolved.x, 0, resolved.z), heading, doorTarget: 0, hatchTarget: 0, speed: 0,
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
  if (occupant.phase === 'walking' || occupant.phase === 'outside') return;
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
      occupant.heading = turnToward(occupant.heading, current.facing ?? Math.PI / 2, consumed);
    }
    if (occupant.elapsed < current.duration - 1e-8) return;
    occupant.leg += 1;
    occupant.elapsed = 0;
  }
  if (occupant.leg >= occupant.legs.length) {
    occupant.doorTarget = 0;
    // Left open while someone is on the roof: it is their way back.
    occupant.hatchTarget = occupant.onRoof ? 1 : 0;
    occupant.speed = 0;
    const left = occupant.phase === 'steppingOut' || (occupant.rear && !occupant.onRoof);
    occupant.phase = left ? 'outside' : 'walking';
  }
}

/** One tick of walking freely: `distance` metres along `moveHeading`, held to the floor. */
export function walkCabin(occupant: CabinOccupant, heading: number, moveHeading: number, distance: number, dt: number): void {
  if (occupant.phase !== 'walking') return;
  occupant.heading = heading;
  const resolved = (occupant.onRoof ? resolveRoofPosition : resolveCabinPosition)(
    occupant.position.x + Math.sin(moveHeading) * distance,
    occupant.position.z + Math.cos(moveHeading) * distance,
  );
  // The pace actually made, so a walker pressed into a corner stops striding.
  occupant.speed = dt > 0 ? Math.hypot(resolved.x - occupant.position.x, resolved.z - occupant.position.z) / dt : 0;
  occupant.position.set(resolved.x, occupant.onRoof ? ROOF_Y : 0, resolved.z);
}

/** The occupant's facing as a rotation in the body frame. */
export function cabinRotation(occupant: CabinOccupant, target = new THREE.Quaternion()): THREE.Quaternion {
  return target.setFromAxisAngle(_up, occupant.heading);
}

const _up = new THREE.Vector3(0, 1, 0);
