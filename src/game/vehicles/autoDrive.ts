/**
 * Auto drive: the controls a driver would give to follow a route, from the vehicle's pose
 * alone. Pure, so it is tested against the real physics steps without a scene; the runtime
 * only feeds it the pose each tick and applies what it returns in place of the keyboard.
 *
 * Ground vehicles follow a road route (busCorridor's `resolveBusRoute`) by pure pursuit, at
 * the speed the route's corners and the signals on it allow, and stop at its end. Aircraft
 * fly the straight line to the destination at a cruise altitude: no road to follow, and no
 * landing, so they hold over the destination until the player takes over.
 *
 * Convention, as everywhere: heading h is (sin h, cos h), so +h turns left, and `turn` is
 * positive to the left.
 */
import { nextBlockingSignalStop, type RouteSignalStop } from '@/world/roads/trafficLights';
import type { LocalPoint } from '@/world/types';
import type { PlayerInputState } from '@/game/player/playerInput';
import {
  buildRideProfile,
  profileSpeedLimit,
  sampleRide,
  stoppingSpeedLimit,
  type RideProfile,
} from './busRouting';
import type { GtaVehicleControls } from './gtaFlight';
import type { HorseGait } from './horseBody';

export type AutopilotKind = 'ground' | 'helicopter' | 'airplane';

export interface AutopilotPose {
  x: number;
  y: number;
  z: number;
  /** Radians, (sin h, cos h). */
  heading: number;
  /** Along the nose, signed, m/s. */
  speed: number;
  /** Vertical speed, m/s. */
  vy: number;
  /** Metres from the nose to the nearest car, bus, train or person dead ahead, or null/absent
   * for a clear road. Ground only: the aircraft fly over what a road vehicle must stop for. */
  clearance?: number | null;
}

export interface AutoDriveOptions {
  /** Top speed on the road, m/s. */
  cruise?: number;
  /** Aircraft: metres above the start to cruise at. */
  altitude?: number;
  signalStops?: readonly RouteSignalStop[];
}

export interface AutoDriveState {
  kind: AutopilotKind;
  path: LocalPoint[];
  profile: RideProfile;
  /** Metres along the path the vehicle has got to; only ever grows. */
  traveled: number;
  cruise: number;
  signalStops: readonly RouteSignalStop[];
  startY: number;
  altitude: number;
  /** Airplane: has left the ground. */
  airborne: boolean;
  /** Airplane: has climbed clear of the runway once. */
  climbedOut: boolean;
  /** The heading and time of the last tick, for the rate the turn is damped by. */
  previousHeading: number | null;
  previousTime: number;
  /** Ground: arrived and stopped. Aircraft: over the destination. */
  arrived: boolean;
  /** Ground: further from the route than it can find its way back from. */
  lost: boolean;
}

export interface AutoDriveStep {
  controls: GtaVehicleControls;
  arrived: boolean;
  lost: boolean;
}

const GROUND_CRUISE = 14;
/** The route profile's corner speeds are set for the bus; a car takes a corner this much
 * faster. */
const CORNER_SCALE = 1.2;
/** Braking the planner may count on, m/s^2: under what any road car manages. */
const PLAN_BRAKE = 3.5;
/** Metres short of a red light's stop line to stand at. */
const SIGNAL_MARGIN = 3;
/** Metres off the route past which the vehicle is no longer following it. */
const LOST_DISTANCE = 45;
/** Metres to stand off an obstacle ahead: enough that a stop that overshoots by a car's
 * length still leaves a gap, and that a lead car braking late is not rear-ended. */
const OBSTACLE_STANDOFF = 4;
const MIN_LOOKAHEAD = 4;
const MAX_LOOKAHEAD = 30;
const ARRIVE_DISTANCE = 3;

const AIR_ARRIVE_DISTANCE = 40;
const HELICOPTER_CRUISE = 28;
const HELICOPTER_ALTITUDE = 45;
const AIRPLANE_ALTITUDE = 120;
const AIRPLANE_ROTATE_SPEED = 38;
const AIRPLANE_CLIMB_OUT = 25;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const wrap = (angle: number): number => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createAutoDrive(
  kind: AutopilotKind,
  path: readonly LocalPoint[],
  from: Pick<AutopilotPose, 'y'>,
  options: AutoDriveOptions = {},
): AutoDriveState {
  const points = path.map((point) => ({ x: point.x, z: point.z }));
  return {
    kind,
    path: points,
    profile: buildRideProfile(points),
    traveled: 0,
    cruise: options.cruise ?? (kind === 'helicopter' ? HELICOPTER_CRUISE : GROUND_CRUISE),
    signalStops: options.signalStops ?? [],
    startY: from.y,
    altitude: options.altitude ?? (kind === 'airplane' ? AIRPLANE_ALTITUDE : HELICOPTER_ALTITUDE),
    airborne: false,
    climbedOut: false,
    previousHeading: null,
    previousTime: 0,
    arrived: false,
    lost: false,
  };
}

/** The straight route an aircraft flies: from where it is to the destination. */
export function straightRoute(from: LocalPoint, to: LocalPoint): LocalPoint[] {
  return [{ x: from.x, z: from.z }, { x: to.x, z: to.z }];
}

/** How far ahead to look for something to stop for at `speed`: the distance it takes to stop,
 * the standoff, and a margin for a sensor that only sees along the nose on a bend. */
export function obstacleSenseRange(speed: number): number {
  const stop = (speed * speed) / (2 * PLAN_BRAKE);
  return clamp(stop + OBSTACLE_STANDOFF + 8, 15, 50);
}

/** Moves `traveled` to where the vehicle is along the path, looking a little behind it and
 * well ahead, and reports how far off the path it is. */
function advance(state: AutoDriveState, pose: AutopilotPose): number {
  const { path, profile } = state;
  let best = Infinity;
  let bestAlong = state.traveled;
  for (let index = 1; index < path.length; index += 1) {
    const end = profile.cumulative[index];
    if (end < state.traveled - 15) continue;
    const start = profile.cumulative[index - 1];
    if (start > state.traveled + 120) break;
    const a = path[index - 1];
    const b = path[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = end - start;
    if (length <= 1e-6) continue;
    const t = clamp(((pose.x - a.x) * dx + (pose.z - a.z) * dz) / (length * length), 0, 1);
    const distance = Math.hypot(pose.x - (a.x + dx * t), pose.z - (a.z + dz * t));
    if (distance < best) {
      best = distance;
      bestAlong = start + t * length;
    }
  }
  state.traveled = Math.max(state.traveled, bestAlong);
  return best;
}

export function stepAutoDrive(state: AutoDriveState, pose: AutopilotPose, timeSeconds: number): AutoDriveStep {
  if (state.path.length < 2) {
    state.arrived = true;
    return { controls: STOPPED, arrived: true, lost: false };
  }
  const step = state.kind === 'ground'
    ? driveGround(state, pose, timeSeconds)
    : state.kind === 'helicopter'
      ? flyHelicopter(state, pose)
      : flyAirplane(state, pose, timeSeconds);
  return { controls: step, arrived: state.arrived, lost: state.lost };
}

const STOPPED: GtaVehicleControls = { forward: 0, turn: 0, boost: false, brake: true, climb: 0 };

function driveGround(state: AutoDriveState, pose: AutopilotPose, timeSeconds: number): GtaVehicleControls {
  const offRoute = advance(state, pose);
  const remaining = state.profile.length - state.traveled;
  if (offRoute > LOST_DISTANCE) state.lost = true;
  if (state.arrived || state.lost) return STOPPED;
  if (remaining < ARRIVE_DISTANCE && Math.abs(pose.speed) < 1) {
    state.arrived = true;
    return STOPPED;
  }

  const lookahead = clamp(MIN_LOOKAHEAD + 0.8 * Math.abs(pose.speed), MIN_LOOKAHEAD, MAX_LOOKAHEAD);
  const aim = sampleRide(state.path, Math.min(state.profile.length, state.traveled + lookahead)).point;
  const error = wrap(Math.atan2(aim.x - pose.x, aim.z - pose.z) - pose.heading);
  const turn = clamp(error * 1.6, -1, 1);

  // The ceilings on speed, as the bus's ride lays them: the cruise, the route's corners,
  // the end of the route, and a red light ahead. A bend in the way it is steering, and a
  // nose pointed away from the route, take their share off the top.
  let limit = Math.min(state.cruise, profileSpeedLimit(state.profile, state.traveled) * CORNER_SCALE);
  limit = Math.min(limit, stoppingSpeedLimit(Math.max(0, remaining - 1), PLAN_BRAKE));
  const blocking = nextBlockingSignalStop([...state.signalStops], state.traveled, timeSeconds);
  if (blocking) {
    const toLine = blocking.traveledMeters - SIGNAL_MARGIN - state.traveled;
    limit = Math.min(limit, stoppingSpeedLimit(Math.max(0, toLine), PLAN_BRAKE));
  }
  if (pose.clearance != null) {
    limit = Math.min(limit, stoppingSpeedLimit(Math.max(0, pose.clearance - OBSTACLE_STANDOFF), PLAN_BRAKE));
  }
  limit *= Math.max(0.3, 1 - Math.abs(error) / 1.2);

  // Pointed well away from the route at a crawl: reverse is no way to turn round, so it
  // creeps forward on full lock.
  const creeping = Math.abs(error) > 1.8;
  const target = creeping ? Math.min(limit, 3) : limit;
  const speedError = target - pose.speed;
  if (speedError < -1.5) return { forward: 0, turn, boost: false, brake: true, climb: 0 };
  return { forward: clamp(speedError * 0.5, -0.3, 1), turn: creeping ? Math.sign(error) : turn, boost: false, brake: false, climb: 0 };
}

function destination(state: AutoDriveState): LocalPoint {
  return state.path[state.path.length - 1];
}

function flyHelicopter(state: AutoDriveState, pose: AutopilotPose): GtaVehicleControls {
  const goal = destination(state);
  const dx = goal.x - pose.x;
  const dz = goal.z - pose.z;
  const distance = Math.hypot(dx, dz);
  const error = wrap(Math.atan2(dx, dz) - pose.heading);
  if (distance < AIR_ARRIVE_DISTANCE) state.arrived = true;

  // Climb to the cruise altitude, hold it, and come down to a hover low over the end.
  const wanted = state.arrived && distance < 12 ? state.startY + 8 : state.startY + state.altitude;
  const climb = clamp((wanted - pose.y) * 0.25 - pose.vy * 0.5, -1, 1);

  const aligned = Math.max(0, Math.cos(error));
  const speedWanted = Math.min(state.cruise, Math.sqrt(2 * 2.5 * distance)) * aligned;
  const forward = clamp((speedWanted - pose.speed) * 0.08, -0.5, 1);
  const lowAndSlow = pose.y < state.startY + state.altitude * 0.5 && distance > 60;
  return {
    forward: lowAndSlow ? Math.min(forward, 0.1) : forward,
    turn: clamp(error * 2, -1, 1),
    boost: false,
    brake: false,
    climb,
  };
}

function flyAirplane(state: AutoDriveState, pose: AutopilotPose, timeSeconds: number): GtaVehicleControls {
  const goal = destination(state);
  const dx = goal.x - pose.x;
  const dz = goal.z - pose.z;
  const distance = Math.hypot(dx, dz);
  const error = wrap(Math.atan2(dx, dz) - pose.heading);
  if (distance < AIR_ARRIVE_DISTANCE * 4) state.arrived = true;
  const climbed = pose.y - state.startY;
  if (!state.airborne && pose.speed >= AIRPLANE_ROTATE_SPEED && climbed > 0.5) state.airborne = true;
  if (state.airborne && climbed >= AIRPLANE_CLIMB_OUT) state.climbedOut = true;

  // How fast the heading is changing, to damp the bank with: banking on the error alone
  // swings it past the destination and back.
  const elapsed = timeSeconds - state.previousTime;
  const rate = state.previousHeading !== null && elapsed > 1e-4 ? wrap(pose.heading - state.previousHeading) / elapsed : 0;
  state.previousHeading = pose.heading;
  state.previousTime = timeSeconds;

  if (!state.airborne) {
    // Down the runway on full throttle, kept on its heading, then the nose up at rotation.
    const rotating = pose.speed >= AIRPLANE_ROTATE_SPEED;
    return { forward: rotating ? -0.5 : 0, turn: clamp(error * 0.8, -0.4, 0.4), boost: true, brake: false, climb: 0 };
  }
  // Over the destination it circles, level, rather than flying on past it.
  const turn = state.arrived ? 0.4 : clamp(error * 0.8 - rate * 0.9, -1, 1);
  if (!state.climbedOut && state.altitude > AIRPLANE_CLIMB_OUT) return { forward: -0.45, turn, boost: true, brake: false, climb: 0 };
  // Altitude held through the climb angle it is asked to fly, since the stick sets a rate
  // of pitch and not an angle: a height error asked of the stick directly overshoots.
  const wanted = state.startY + state.altitude;
  const speed = Math.max(30, pose.speed);
  const angleWanted = Math.asin(clamp(clamp((wanted - pose.y) * 0.1, -8, 8) / speed, -0.5, 0.5));
  const angle = Math.asin(clamp(pose.vy / speed, -0.9, 0.9));
  return { forward: clamp(-(angleWanted - angle) * 3, -0.5, 0.5), turn, boost: true, brake: false, climb: 0 };
}

/** Whether the player is touching any driving or flying control, so auto drive hands back
 * immediately while leaving mouse/arrow look free. */
export function hasAutoDriveOverride(input: PlayerInputState): boolean {
  return Math.abs(input.forward) > 0.05
    || Math.abs(input.turn) > 0.05
    || input.brake
    || input.boost
    || input.jump
    || input.crouch
    || Math.abs(input.vertical) > 0.05;
}

/** Maps autopilot ground controls into the horse's discrete gaits and turn rate. */
export function autoDriveHorseInput(controls: GtaVehicleControls): { gait: HorseGait; turn: number } {
  const gait: HorseGait = controls.brake || controls.forward <= 0.05
    ? 'stand'
    : controls.forward > 0.7 ? 'canter' : controls.forward > 0.3 ? 'trot' : 'walk';
  return { gait, turn: controls.turn };
}

