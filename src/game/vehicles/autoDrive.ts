/**
 * Auto drive: the controls a driver would give to follow a route, from the vehicle's pose
 * alone. Pure, so it is tested against the real physics steps without a scene; the runtime
 * only feeds it the pose each tick and applies what it returns in place of the keyboard.
 *
 * Ground vehicles follow a line down the road (busCorridor's `resolveDriveRoute`) by pure pursuit, at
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
  /** The same, read along a line PASS_OFFSET to the left and to the right of the vehicle, and
   * against walls and props as well: whether there is room to go round. Only read while
   * `wantsSideProbes` says so; absent, the controller does not try to pass. */
  clearanceLeft?: number | null;
  clearanceRight?: number | null;
}

export interface AutoDriveOptions {
  /** Top speed on the road, m/s. */
  cruise?: number;
  /** Aircraft: metres above the start to cruise at. */
  altitude?: number;
  signalStops?: readonly RouteSignalStop[];
  /** Ground: whether it can back off what it is stuck against; a horse does not. */
  reverses?: boolean;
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
  /** Ground: the last clearance read and when, to tell how fast what is ahead is moving. */
  lastClearance: number | null;
  lastClearanceTime: number;
  /** Ground: the speed of what is ahead along the route, smoothed, m/s; null for nothing. */
  obstacleSpeed: number | null;
  /** Ground: since when what is ahead has been standing still, seconds, or null. */
  blockedSince: number | null;
  /** Ground: going round an obstacle, on which side (+1 left), from where along the route,
   * the gap it set out with, and since when it has been stuck doing it. */
  pass: { side: 1 | -1; from: number; gap: number; stuckSince: number | null } | null;
  reverses: boolean;
  /** Ground: since when it has been pushing without moving, seconds, or null. */
  pushingSince: number | null;
  /** Ground: until when it is backing off what it was pushing against, seconds, or null. */
  backingUntil: number | null;
  /** Ground: how often it has backed off since `backedFrom`, metres along the route. */
  backedOff: number;
  backedFrom: number;
}

export interface AutoDriveStep {
  controls: GtaVehicleControls;
  arrived: boolean;
  lost: boolean;
}

const GROUND_CRUISE = 14;
/** The route profile's corner speeds are set for the bus; a car takes a corner this much
 * faster. */
const CORNER_SCALE = 1.35;
/** Braking the planner may count on, m/s^2: under what any road car manages. */
const PLAN_BRAKE = 3.5;
/** Metres short of a red light's stop line to stand at. */
const SIGNAL_MARGIN = 3;
/** Metres off the route past which the vehicle is no longer following it. Past the lane beside
 * a pass and a corner overshot, and short of the next street over. */
const LOST_DISTANCE = 30;
/** Metres of the route ahead it may have got to since the last tick: enough for any speed, and
 * short of where a route that comes back past itself, round a block or a ramp, does so. Far
 * off the route it looks the longer way, since it may have cut a bend. */
const PROGRESS_WINDOW = 25;
const REJOIN_WINDOW = 120;
const REJOIN_DISTANCE = 10;
/** Metres a leg running against the vehicle's nose counts as further away than it is: the way
 * back, a lane over, after turning round. */
const AGAINST_PENALTY = 8;
/** Metres to stand off an obstacle ahead: enough that a stop that overshoots by a car's
 * length still leaves a gap, and that a lead car braking late is not rear-ended. */
const OBSTACLE_STANDOFF = 4;
/** Metres to the side to go round on: a lane's width, so the line clears a car in the lane
 * it leaves with a door's width to spare. */
export const PASS_OFFSET = 3.2;
/** What is ahead moving slower than this is standing: parked, broken down, or a person. */
const STANDING_SPEED = 1.5;
/** Metres to stop short of something standing, rather than OBSTACLE_STANDOFF: room to steer
 * out round it, which a car cannot do from a bumper's length behind. */
const STANDING_STANDOFF = 10;
/** Something standing this close, for this long, and it looks to go round. Long enough that
 * a car ahead pulling away from a standstill is not overtaken at every junction. */
const PASS_TRIGGER = 24;
const BLOCKED_SECONDS = 1;
/** How much further the side line must be clear than the obstacle is away: the obstacle's
 * own length (a bus is 12 m) and room to come back in beyond it. */
const PASS_CLEAR = 14;
/** Metres past where the obstacle was before it comes back in, at the least. */
const PASS_LENGTH = 16;
const PASS_SPEED = 7;
/** Stuck this long mid-pass (oncoming car, a gap that closed) and it gives up and goes back. */
const PASS_GIVE_UP = 5;
/** Slower than this while it means to drive is pushing against something: a wall, a tree, a
 * kerb too high. */
const PUSHING_SPEED = 0.4;
/** Seconds of that before it backs off, and how long it backs for: some four metres. */
const PUSHING_SECONDS = 2.5;
const BACKING_SECONDS = 2.6;
/** Backed off this often within BACKED_PROGRESS metres, it is not getting through. */
const MAX_BACKED_OFF = 4;
const BACKED_PROGRESS = 15;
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
    lastClearance: null,
    lastClearanceTime: 0,
    obstacleSpeed: null,
    blockedSince: null,
    pass: null,
    reverses: options.reverses ?? true,
    pushingSince: null,
    backingUntil: null,
    backedOff: 0,
    backedFrom: 0,
  };
}

/** The same drive along a new route: the planner's way back from wherever the vehicle got
 * lost to the destination it was driving to, keeping its pace and, for aircraft, the height
 * it set out to hold. */
export function rerouteAutoDrive(
  state: AutoDriveState,
  path: readonly LocalPoint[],
  signalStops: readonly RouteSignalStop[] = [],
): AutoDriveState {
  return createAutoDrive(state.kind, path, { y: state.startY }, {
    cruise: state.cruise, altitude: state.altitude, signalStops, reverses: state.reverses,
  });
}

/** Where the drive is going: the end of its route. */
export function autoDriveDestination(state: AutoDriveState): LocalPoint {
  return state.path[state.path.length - 1];
}

/** The straight route an aircraft flies: from where it is to the destination. */
export function straightRoute(from: LocalPoint, to: LocalPoint): LocalPoint[] {
  return [{ x: from.x, z: from.z }, { x: to.x, z: to.z }];
}

/** Whether the runtime should read `clearanceLeft`/`clearanceRight` this tick: only while
 * stood behind something or going round it, since every ray walks every body in the world. */
export function wantsSideProbes(state: AutoDriveState): boolean {
  return state.kind === 'ground' && (state.blockedSince !== null || state.pass !== null);
}

/** How far ahead to look for something to stop for at `speed`: the distance it takes to stop,
 * the standoff, and a margin for a sensor that only sees along the nose on a bend. */
export function obstacleSenseRange(speed: number): number {
  const stop = (speed * speed) / (2 * PLAN_BRAKE);
  return clamp(stop + OBSTACLE_STANDOFF + 8, 15, 50);
}

/** Index of the point that ends the leg `along` metres into the route. A search, not a walk:
 * a route has a point every metre, and this is asked twice a tick. */
function legAt({ cumulative }: RideProfile, along: number): number {
  let low = 1;
  let high = cumulative.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cumulative[middle] < along) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** Where the route is `along` metres in, and which way it runs there. */
function routeAt({ path, profile }: AutoDriveState, along: number): { x: number; z: number; heading: number } {
  const index = legAt(profile, along);
  const a = path[index - 1];
  const b = path[index];
  const length = profile.cumulative[index] - profile.cumulative[index - 1];
  const t = length > 0 ? clamp((along - profile.cumulative[index - 1]) / length, 0, 1) : 1;
  return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t, heading: Math.atan2(b.x - a.x, b.z - a.z) };
}

/** Moves `traveled` to where the vehicle is along the path, looking a little behind it and
 * on ahead, and reports how far off the path it is. */
function advance(state: AutoDriveState, pose: AutopilotPose): number {
  const near = nearestAlong(state, pose, PROGRESS_WINDOW);
  const found = near.away > REJOIN_DISTANCE ? nearestAlong(state, pose, REJOIN_WINDOW) : near;
  state.traveled = Math.max(state.traveled, found.along);
  return found.away;
}

function nearestAlong({ path, profile, traveled }: AutoDriveState, pose: AutopilotPose, window: number): { away: number; along: number } {
  let least = Infinity;
  const found = { away: Infinity, along: traveled };
  const noseX = Math.sin(pose.heading);
  const noseZ = Math.cos(pose.heading);
  for (let index = legAt(profile, Math.max(0, traveled - 15)); index < path.length; index += 1) {
    const start = profile.cumulative[index - 1];
    if (start > traveled + window) break;
    const length = profile.cumulative[index] - start;
    if (length <= 1e-6) continue;
    const a = path[index - 1];
    const dx = path[index].x - a.x;
    const dz = path[index].z - a.z;
    const t = clamp(((pose.x - a.x) * dx + (pose.z - a.z) * dz) / (length * length), 0, 1);
    const away = Math.hypot(pose.x - (a.x + dx * t), pose.z - (a.z + dz * t));
    const weighed = away + (dx * noseX + dz * noseZ < 0 ? AGAINST_PENALTY : 0);
    if (weighed < least) {
      least = weighed;
      found.away = away;
      found.along = start + t * length;
    }
  }
  return found;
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

  const blocking = nextBlockingSignalStop([...state.signalStops], state.traveled, timeSeconds);
  planPass(state, pose, timeSeconds, blocking ? blocking.traveledMeters - state.traveled : Infinity, remaining);
  const offset = state.pass ? state.pass.side * PASS_OFFSET : 0;

  // The pass is no more than a line beside the route: pure pursuit aims at the point a lane
  // over, and the lookahead turns the step into a lane change.
  const lookahead = clamp(MIN_LOOKAHEAD + 0.8 * Math.abs(pose.speed), MIN_LOOKAHEAD, MAX_LOOKAHEAD);
  const sample = routeAt(state, Math.min(state.profile.length, state.traveled + lookahead));
  const aim = { x: sample.x + Math.cos(sample.heading) * offset, z: sample.z - Math.sin(sample.heading) * offset };
  const error = wrap(Math.atan2(aim.x - pose.x, aim.z - pose.z) - pose.heading);
  const turn = clamp(error * 1.6, -1, 1);

  // The ceilings on speed, as the bus's ride lays them: the cruise, the route's corners,
  // the end of the route, and a red light ahead. A bend in the way it is steering, and a
  // nose pointed away from the route, take their share off the top.
  let limit = Math.min(state.cruise, profileSpeedLimit(state.profile, state.traveled) * CORNER_SCALE);
  limit = Math.min(limit, stoppingSpeedLimit(Math.max(0, remaining - 1), PLAN_BRAKE));
  if (blocking) {
    const toLine = blocking.traveledMeters - SIGNAL_MARGIN - state.traveled;
    limit = Math.min(limit, stoppingSpeedLimit(Math.max(0, toLine), PLAN_BRAKE));
  }
  if (pose.clearance != null) {
    const standing = state.obstacleSpeed !== null && state.obstacleSpeed < STANDING_SPEED;
    const standoff = standing && !state.pass ? STANDING_STANDOFF : OBSTACLE_STANDOFF;
    const room = stoppingSpeedLimit(Math.max(0, pose.clearance - standoff), PLAN_BRAKE);
    // Pulling out from behind it, the nose still points at it until the car has moved, and
    // it cannot steer standing still: a crawl, while there is a metre and a half to spare.
    const pullingOut = state.pass && pose.clearance > 1.5 ? 2 : 0;
    limit = Math.min(limit, Math.max(room, pullingOut));
  }
  if (state.pass) limit = Math.min(limit, PASS_SPEED);
  limit *= Math.max(0.3, 1 - Math.abs(error) / 1.2);

  // Pointed well away from the route at a crawl: reverse is no way to turn round, so it
  // creeps forward on full lock.
  const creeping = Math.abs(error) > 1.8;
  const target = creeping ? Math.min(limit, 3) : limit;
  if (backOff(state, pose, target, timeSeconds)) {
    // Backing, the wheel turns the nose the other way.
    return { forward: -0.6, turn: -Math.sign(error), boost: false, brake: false, climb: 0 };
  }
  if (state.lost) return STOPPED;
  const speedError = target - pose.speed;
  if (speedError < -1.5) return { forward: 0, turn, boost: false, brake: true, climb: 0 };
  return { forward: clamp(speedError * 0.5, -0.3, 1), turn: creeping ? Math.sign(error) : turn, boost: false, brake: false, climb: 0 };
}

/** Whether it is backing off something its rays do not tell it of, a wall or a tree, which it
 * has been pushing against. Lost, once that has been tried enough in one place. */
function backOff(state: AutoDriveState, pose: AutopilotPose, target: number, time: number): boolean {
  if (state.backingUntil !== null) {
    if (time < state.backingUntil) return true;
    state.backingUntil = null;
  }
  if (target <= 1 || Math.abs(pose.speed) > PUSHING_SPEED) {
    state.pushingSince = null;
    return false;
  }
  state.pushingSince ??= time;
  if (time - state.pushingSince < PUSHING_SECONDS) return false;
  state.pushingSince = null;
  if (state.traveled > state.backedFrom + BACKED_PROGRESS) state.backedOff = 0;
  if (state.backedOff === 0) state.backedFrom = state.traveled;
  state.backedOff += 1;
  if (state.backedOff > MAX_BACKED_OFF) {
    state.lost = true;
    return false;
  }
  if (!state.reverses) return false;
  state.backingUntil = time + BACKING_SECONDS;
  return true;
}

/** How fast what is ahead is moving along the route: the vehicle's own speed plus how fast
 * the gap opens. Smoothed over about half a second, since the rays catch a car's corners as
 * it turns and the gap jumps. */
function trackObstacle(state: AutoDriveState, pose: AutopilotPose, time: number): void {
  const clearance = pose.clearance ?? null;
  if (clearance === null) {
    state.lastClearance = null;
    state.obstacleSpeed = null;
    return;
  }
  const elapsed = time - state.lastClearanceTime;
  if (state.lastClearance !== null && elapsed > 1e-4 && elapsed < 0.5) {
    const opening = (clearance - state.lastClearance) / elapsed;
    // A jump of metres in a tick is a different thing coming into view, not a speed.
    if (Math.abs(opening) < 40) {
      const measured = pose.speed + opening;
      const blend = Math.min(1, elapsed / 0.5);
      state.obstacleSpeed = state.obstacleSpeed === null ? measured : state.obstacleSpeed + (measured - state.obstacleSpeed) * blend;
    }
  }
  state.lastClearance = clearance;
  state.lastClearanceTime = time;
}

/** Starts, finishes or abandons going round something in the way. */
function planPass(state: AutoDriveState, pose: AutopilotPose, time: number, toRedLight: number, remaining: number): void {
  trackObstacle(state, pose, time);
  const standing = state.obstacleSpeed !== null && state.obstacleSpeed < STANDING_SPEED;
  const blocked = pose.clearance != null && pose.clearance < PASS_TRIGGER && standing;
  const pass = state.pass;
  if (pass) {
    // Back into the lane once well past where the obstacle stood and that lane is clear
    // ahead; reading it from beside the obstacle would see the obstacle itself.
    const home = pass.side === 1 ? pose.clearanceRight : pose.clearanceLeft;
    const past = state.traveled > pass.from + pass.gap + PASS_LENGTH;
    if (past && home !== undefined && (home === null || home > OBSTACLE_STANDOFF * 2)) {
      state.pass = null;
      state.blockedSince = null;
      return;
    }
    // Stuck is stood still in the passing line behind something: an oncoming car, or a gap
    // that turned out not to be one.
    const stuck = pose.clearance != null && pose.clearance < STANDING_STANDOFF && Math.abs(pose.speed) < 1;
    pass.stuckSince = stuck ? pass.stuckSince ?? time : null;
    if (pass.stuckSince !== null && time - pass.stuckSince >= PASS_GIVE_UP) {
      state.pass = null;
      state.blockedSince = time;
    }
    return;
  }
  if (!blocked) {
    state.blockedSince = null;
    return;
  }
  state.blockedSince ??= time;
  if (time - state.blockedSince < BLOCKED_SECONDS) return;
  const gap = pose.clearance ?? 0;
  // A car standing with a red light just past it is the queue for the light, not a car to go
  // round; and one near the end of the route leaves no road to come back in on.
  const beyond = gap + PASS_CLEAR + PASS_LENGTH;
  if (toRedLight < beyond || remaining < beyond) return;
  const roomy = (side: number | null | undefined) => side !== undefined && (side === null || side > gap + PASS_CLEAR);
  // Left first: traffic keeps right here, so the overtaking side is the left.
  const side = roomy(pose.clearanceLeft) ? 1 : roomy(pose.clearanceRight) ? -1 : 0;
  if (side !== 0) state.pass = { side, from: state.traveled, gap, stuckSince: null };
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

