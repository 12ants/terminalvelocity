/**
 * The walk off the bus: from wherever the rider stands in the saloon, along the aisle to
 * the door, out through it and onto the kerb, facing the way they are going.
 *
 * Routed rather than eased between fixed waypoints. The old walk went from the rider to a
 * point behind the door and only then forward to it, whichever end of the bus they started
 * at, so a rider standing just ahead of the door walked away from it first; it stopped
 * dead at every waypoint; and it covered every route in the same 2.2s, a stroll from the
 * doorway and a sprint from the front. It also never turned the body, which slid out of
 * the door sideways still facing the windscreen.
 *
 * Here the route is planned once from the start point (planAlightRoute): straight down the
 * aisle to level with the door, a turn, out, and a turn along the pavement. Its corners are rounded so the walk keeps
 * moving through them; it is timed by its length at a walking pace; and it is eased once
 * over its whole length, so the rider sets off and stops but never halts on the way. The
 * facing is the direction of travel, turned from wherever the rider faced at the start.
 *
 * Pure, in the bus's local frame: x across (+x is the bus's left; the door is on the
 * right, at -x), z along (+z toward the front). A heading h walks along (sin h, cos h).
 */
import type { LocalPoint } from '@/world/types';
import type { BusLifecycleState, BusPhase } from './busLifecycle';
import { BUS_DIMENSIONS } from './busGeometry';

/** The seat spot a walk starts from when it is given no start. */
const DEFAULT_START: LocalPoint = { x: 0.88, z: -4.35 };
/** The middle of the aisle. */
const AISLE_X = 0;
/** Halfway along the doorway. */
const DOOR_Z = (BUS_DIMENSIONS.doorBackZ + BUS_DIMENSIONS.doorFrontZ) / 2;
/** The door line, where the bodywork is: matches busModel's BUS_DOOR_SIDE_X. */
const DOOR_X = -1.26;
/**
 * How far from level with the middle of the door the rider may turn out of the aisle. A
 * rider already standing within this of the door heads for it at an angle instead of
 * stepping back to square up; any further and the angle would take the body through the
 * door frame (the doorway is 1.8m long and the body 0.6m across).
 */
const TURN_SLACK = 0.45;
/** The tightest a corner of the route is rounded to, in metres. Wider would cut the corner
 * into the seat rows; tighter reads as a pivot on the spot. */
const CORNER_RADIUS = 0.55;
/** Points per rounded corner: enough that the curve reads as one, few enough to be free. */
const CORNER_STEPS = 8;
/** Average pace along the route, m/s. The ease is fastest in the middle at 1.5x this, so
 * this keeps the peak a little over the brisk cabin pace (gameplayConfig MOVEMENT): the
 * walk off is mostly down the aisle, where the rider shuffles rather than jogs. */
const ALIGHT_PACE = 1.5;
/** The shortest and longest a walk off takes, in seconds: a rider at the door still takes
 * a visible step or two, and one at the far end of the bus is not kept walking forever. */
const ALIGHT_MIN_SECONDS = 1.2;
const ALIGHT_MAX_SECONDS = 5;
/** The share of the walk over which the body turns from its starting facing onto the
 * route: about a third of a second on a short walk, so the first step is not a pivot. */
const TURN_IN_SHARE = 0.18;
/** Half the stretch of route the facing is read across, in metres. Read off a single leg,
 * the facing stepped by a corner's whole share at each of its points; read across a span
 * it comes round smoothly. */
const FACING_SPAN = 0.2;

/** How far out from the bus the walk steps before turning along the pavement. */
const KERB_X = -2.4;
/** How far along the pavement, toward the front, the walk goes after stepping out. Without
 * it the walk ended facing straight out of the door, and the chase camera that takes over
 * behind the player sat inside the bus looking out through the glass. Turned along the
 * pavement, the camera comes to rest outside, behind the player on the kerb. */
const PAVEMENT_STEP = 1.2;

/** Where the walk sets the player down: on the kerb side, clear of the body, a step on
 * from the door toward the front of the bus. */
export const ALIGHT_KERB_END: LocalPoint = { x: KERB_X, z: DOOR_Z + PAVEMENT_STEP };

export interface AlightRoute {
  /** The route as a dense polyline, corners already rounded. */
  points: readonly LocalPoint[];
  /** Distance along the route to each point, from 0 at the first. */
  distances: readonly number[];
  /** The route's whole length, in metres. */
  length: number;
  /** The facing the rider had when the walk began. */
  startHeading: number;
}

interface AlightPose extends LocalPoint {
  /** The body's facing, bus-local. */
  heading: number;
}

function distance(a: LocalPoint, b: LocalPoint): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** The corner points the route turns at, before rounding: a point repeated within a few
 * centimetres of the last says nothing new and would only make a zero-length corner. */
function waypoints(start: LocalPoint): LocalPoint[] {
  const turnZ = Math.min(DOOR_Z + TURN_SLACK, Math.max(DOOR_Z - TURN_SLACK, start.z));
  const raw: LocalPoint[] = [
    start,
    { x: AISLE_X, z: turnZ },
    { x: DOOR_X, z: DOOR_Z },
    { x: KERB_X, z: DOOR_Z },
    ALIGHT_KERB_END,
  ];
  const kept: LocalPoint[] = [raw[0]];
  for (const point of raw.slice(1)) {
    if (distance(kept[kept.length - 1], point) > 0.05) kept.push(point);
  }
  return kept;
}

/** Swaps each inner corner for a quadratic curve that leaves and rejoins the straight
 * legs either side of it, so the walk bends through the corner instead of pivoting. */
function roundCorners(corners: readonly LocalPoint[]): LocalPoint[] {
  if (corners.length < 3) return [...corners];
  const out: LocalPoint[] = [corners[0]];
  for (let index = 1; index < corners.length - 1; index += 1) {
    const before = corners[index - 1];
    const corner = corners[index];
    const after = corners[index + 1];
    const inLength = distance(before, corner);
    const outLength = distance(corner, after);
    // Half of either leg at most, so two corners sharing a short leg never overlap.
    const radius = Math.min(CORNER_RADIUS, inLength / 2, outLength / 2);
    const entry = {
      x: corner.x + (before.x - corner.x) / inLength * radius,
      z: corner.z + (before.z - corner.z) / inLength * radius,
    };
    const exit = {
      x: corner.x + (after.x - corner.x) / outLength * radius,
      z: corner.z + (after.z - corner.z) / outLength * radius,
    };
    for (let step = 0; step <= CORNER_STEPS; step += 1) {
      const t = step / CORNER_STEPS;
      const a = (1 - t) * (1 - t);
      const b = 2 * (1 - t) * t;
      const c = t * t;
      out.push({ x: a * entry.x + b * corner.x + c * exit.x, z: a * entry.z + b * corner.z + c * exit.z });
    }
  }
  out.push(corners[corners.length - 1]);
  return out;
}

/** Plans the walk off from where the rider stands, facing `startHeading` (bus-local). */
export function planAlightRoute(start: LocalPoint = DEFAULT_START, startHeading = 0): AlightRoute {
  const points = roundCorners(waypoints(start));
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + distance(points[index - 1], points[index]));
  }
  return { points, distances, length: distances[distances.length - 1], startHeading };
}

/** How long the walk takes: its length at the walking pace, within the bounds. */
export function alightSeconds(route: AlightRoute): number {
  return Math.min(ALIGHT_MAX_SECONDS, Math.max(ALIGHT_MIN_SECONDS, route.length / ALIGHT_PACE));
}

function smootherstep(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

/** The point `along` metres into the route, clamped to its ends. */
function pointAt(route: AlightRoute, along: number): LocalPoint {
  const { points, distances, length } = route;
  const clamped = Math.min(length, Math.max(0, along));
  let leg = 0;
  while (leg < distances.length - 2 && distances[leg + 1] < clamped) leg += 1;
  const from = points[leg];
  const to = points[leg + 1];
  const legLength = distances[leg + 1] - distances[leg];
  const amount = legLength > 0 ? Math.min(1, Math.max(0, (clamped - distances[leg]) / legLength)) : 1;
  // The end exactly, not a rounding error off it: the kerb spot is where the hand-over to
  // the on-foot controller is checked against.
  if (amount >= 1) return { x: to.x, z: to.z };
  return { x: from.x + (to.x - from.x) * amount, z: from.z + (to.z - from.z) * amount };
}

/**
 * Where the rider is, and which way they face, `progress` (0..1, the lifecycle's) of the
 * way through the walk. Eased over the whole route, so the walk sets off and stops gently
 * and keeps its pace through the corners.
 */
export function sampleAlightRoute(route: AlightRoute, progress: number): AlightPose {
  const clamped = Math.min(1, Math.max(0, progress));
  const { points, length } = route;
  if (points.length < 2 || length <= 0) {
    return { x: points[0].x, z: points[0].z, heading: route.startHeading };
  }
  const along = smootherstep(clamped) * length;
  const here = pointAt(route, along);
  const behind = pointAt(route, along - FACING_SPAN);
  const ahead = pointAt(route, along + FACING_SPAN);
  const travel = Math.atan2(ahead.x - behind.x, ahead.z - behind.z);
  // Turned onto the route over the first stretch of the walk, from the facing the rider had
  // when the doors opened: the shortest way round, so a quarter turn is never three.
  const turnIn = smootherstep(Math.min(1, clamped / TURN_IN_SHARE));
  const heading = wrapAngle(route.startHeading + wrapAngle(travel - route.startHeading) * turnIn);
  return { x: here.x, z: here.z, heading };
}

/** How fast the rider is walking `progress` of the way through the walk, in m/s: the
 * route's length over its time, shaped by the ease (zero at either end). */
export function alightSpeed(route: AlightRoute, progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return route.length * 30 * t * t * (1 - t) * (1 - t) / alightSeconds(route);
}

/** Where the step down begins: a little inside the door line, where the floor ends. */
const STEP_DOWN_FROM_X = DOOR_X + 0.2;

/**
 * How far down from the saloon floor to the kerb the rider is, 0 to 1, at a point on the
 * walk: on the floor until the doorway, down over the step and out to the kerb spot.
 */
export function alightStepDown(local: LocalPoint): number {
  const t = (STEP_DOWN_FROM_X - local.x) / (STEP_DOWN_FROM_X - ALIGHT_KERB_END.x);
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * The walk's position alone, for callers that only place the body. Plans the route from
 * `start` on every call, so it is for tests and one-off reads, not a per-frame path.
 */
export function sampleAlightPath(progress: number, start: LocalPoint = DEFAULT_START): LocalPoint {
  const { x, z } = sampleAlightRoute(planAlightRoute(start), progress);
  return { x, z };
}

/**
 * How far along the walk the player should be placed this tick, or null when the walk
 * is not running.
 *
 * The tick the walk finishes in counts too, at 1. That tick's lifecycle already reads
 * `waiting`, while the player is still in `bus` mode, so the riding block has just written
 * the rider's cabin pose over the walk's. Placing the walk only while the phase reads
 * `alighting` skipped exactly that last tick and handed the on-foot player over at the
 * aisle spot inside the parked bus, however the ride ended (B, the driver's yes, or the
 * end of the route).
 */
export function alightWalkProgress(
  previousPhase: BusPhase,
  next: Pick<BusLifecycleState, 'phase' | 'alightProgress'>,
): number | null {
  if (next.phase === 'alighting') return next.alightProgress;
  if (previousPhase === 'alighting') return 1;
  return null;
}
