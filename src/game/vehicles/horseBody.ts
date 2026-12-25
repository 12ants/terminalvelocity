/**
 * The horse: a third controllable body alongside the car and the on-foot player, built
 * as a genuinely separate control mode rather than a second `carryDrivenBody`.
 *
 * `carryDrivenBody` (see terminalVelocityRuntime.tsx) exists for bodies whose *pose is computed
 * elsewhere* — a route, a walk controller — and only overwrites a physics body's pose so
 * props feel its momentum; it is explicitly flagged in docs/todo/play.md as a kinematic-body
 * workaround against engine internals. The horse is the opposite shape of problem: its
 * pose *is* the state driven directly by player input (gait selection + turn), stepped
 * forward here in plain math, with the ground read back from `terrainHeightAt` every
 * step so it neither hovers above nor sinks into sloped terrain. Nothing here touches a
 * `RigidBody` or the physics broadphase — mounting is a mode transition (see the car's
 * enter/exit-vehicle proximity check in terminalVelocityRuntime.tsx, `PlayerMode`), not a physics
 * takeover, matching the pattern the car and bus already use for whose input drives what.
 *
 * Pure and WebGL-free by construction: `terrainHeightAt` is injected, so this module has
 * no dependency on three.js's renderer or any GPU context and is fully unit-testable.
 */

import { HORSE } from '@/game/gameplayConfig';
import { DISMOUNT_SECONDS, MOUNT_SECONDS } from '@/game/player/riderPose';

export type HorseGait = 'stand' | 'walk' | 'trot' | 'canter' | 'gallop';
/** 'mounting' and 'dismounting' are the rider on the way up or down: the horse stands, and
 * nothing steers it. */
type HorseMode = 'idle' | 'mounting' | 'mounted' | 'dismounting';

/** Metres per second at each gait. The rider picks a gait, not a speed, and the horse gets
 * to it and stays there; how it gets there is `speed`, below. */
export const GAIT_SPEED_MPS: Record<HorseGait, number> = HORSE.gaitSpeedMps;

/** How fast heading turns at speed, radians/second — a horse steers by leaning and does
 * not pivot in place, so turn rate is deliberately modest next to the car's. */
const TURN_RATE_RAD_PER_S = HORSE.turnRateRadPerS;

/** How close the player must be to mount, in metres — the same order of magnitude as the
 * car's enter-prompt proximity in terminalVelocityRuntime.tsx. */
export const MOUNT_RANGE_METERS = HORSE.mountRangeMeters;

export interface HorseState {
  mode: HorseMode;
  gait: HorseGait;
  x: number;
  z: number;
  y: number;
  heading: number;
  /** Ground speed, m/s: on its way to the gait's own, so a horse takes a few strides to
   * break into a canter and a few to pull up out of one. */
  speed: number;
  /** Climbing or falling, m/s, while it is off the ground; null with its feet on it. */
  vy: number | null;
  /** Seconds since it last came down, so a held jump is a row of leaps and not a buzz. */
  landed: number;
  /** Seconds into getting on or off. */
  moving: number;
  /** Which side that is from: 1 the horse's left, -1 its right. */
  side: 1 | -1;
}

/** m/s² into a faster gait and down out of one. Pulling up is the brisker, being mostly
 * done for something in the way. */
const SPEED_UP = 7;
const PULL_UP = 11;
/** Slower than this, m/s, and a rider can swing down. */
const DISMOUNT_SPEED = 0.2;
/** Feet down for this long before it leaps again, seconds. */
const JUMP_REST = 0.22;
/** How much of its steering it keeps in the air. */
const AIR_STEER = 0.35;
/** Ground that falls away further than this in one step, metres, is ridden off and not
 * down: a wall or a bank's edge. A gallop down the steepest slope drops half of it. */
const DROP_OFF = 0.45;

export interface HorseInput {
  /** The rider's chosen gait. Only meaningful while mounted. */
  gait: HorseGait;
  /** -1..1, steering input; positive turns right. */
  turn: number;
  /** Asks for a leap, for as long as it is held. */
  jump?: boolean;
}

export function createHorseState(x: number, z: number, heading = 0, y = 0): HorseState {
  return { mode: 'idle', gait: 'stand', x, z, y, heading, speed: 0, vy: null, landed: 1, moving: 0, side: 1 };
}

function distanceTo(state: HorseState, point: { x: number; z: number }): number {
  return Math.hypot(state.x - point.x, state.z - point.z);
}

/** Whether a rider standing at `riderPoint` is close enough to mount this horse. */
export function canMount(state: HorseState, riderPoint: { x: number; z: number }): boolean {
  return state.mode === 'idle' && state.vy === null && distanceTo(state, riderPoint) <= MOUNT_RANGE_METERS;
}

/** Mounts the horse if the rider is in range; otherwise returns the horse unchanged —
 * mirrors the car's enter-vehicle path, which likewise no-ops outside its proximity
 * check rather than teleporting the player to the vehicle. */
export function mount(state: HorseState, riderPoint: { x: number; z: number }, side: 1 | -1 = 1): HorseState {
  if (!canMount(state, riderPoint)) return state;
  return { ...state, mode: 'mounting', gait: 'stand', speed: 0, moving: 0, side };
}

/** Starts getting off: the horse pulls up first if it is moving, then stands while the
 * rider swings down on `side`. Only once settled in the saddle. */
export function dismount(state: HorseState, side: 1 | -1 = 1): HorseState {
  if (state.mode !== 'mounted') return state;
  return { ...state, mode: 'dismounting', gait: 'stand', moving: 0, side };
}

/** Takes the rider off at once, wherever they were: they were moved, not got off. */
export function release(state: HorseState): HorseState {
  return state.mode === 'idle' ? state : { ...state, mode: 'idle', gait: 'stand', speed: 0, vy: null, moving: 0 };
}

/** How far through getting on or off, 0 to 1. */
export function moveProgress(state: HorseState): number {
  if (state.mode === 'mounting') return Math.min(1, state.moving / MOUNT_SECONDS);
  if (state.mode === 'dismounting') return Math.min(1, state.moving / DISMOUNT_SECONDS);
  return state.mode === 'mounted' ? 1 : 0;
}

/**
 * How deep the horse will wade before it refuses, in metres — chest-deep on a horse, and
 * comfortably past anything the shallows of a shelving shore actually hold.
 *
 * The horse refuses rather than swims. It could be made to swim — the pill and the blob
 * both do — but that is a whole second movement state for a body with a five-gait
 * animation rig and nothing to drive a swimming one with, and a rider who cannot tell
 * whether the horse is about to swim or stop is worse off than one who knows the water's
 * edge is the edge. So deep water is a wall you can turn away from.
 */
export const HORSE_MAX_WADE_DEPTH = 1;

/**
 * Advances the horse by `dt` seconds. One on its own is moved by the same input, its own
 * mind's instead of a rider's (horseRoam.ts). Movement is the speed it has got to along its heading, heading integrates turn
 * input, and height is re-sampled from `terrainHeightAt` after moving, the same
 * terrain-following contract the car and the on-foot player have, so the horse neither
 * floats above a slope nor is buried by one. `slide` is where a step to a point really
 * ends, round whatever stands there.
 */
export function stepHorse(
  state: HorseState,
  input: HorseInput,
  dt: number,
  terrainHeightAt: (point: { x: number; z: number }) => number,
  canStandAt: (point: { x: number; z: number }) => boolean = () => true,
  slide: (point: { x: number; z: number }) => { x: number; z: number } = (point) => point,
): HorseState {
  if (state.mode === 'mounting') {
    const moving = state.moving + dt;
    return moving >= MOUNT_SECONDS ? { ...state, mode: 'mounted', moving: 0 } : { ...state, moving };
  }
  const leaving = state.mode === 'dismounting';
  if (leaving && state.vy === null && state.speed <= DISMOUNT_SPEED) {
    const moving = state.moving + dt;
    return moving >= DISMOUNT_SECONDS ? release(state) : { ...state, speed: 0, moving };
  }

  const gait = leaving ? 'stand' : input.gait;
  let vy = state.vy;
  let landed = Math.min(1, state.landed + dt);
  if (vy === null && input.jump && !leaving && landed >= JUMP_REST) vy = HORSE.jump.speed;
  const aloft = vy !== null;
  const heading = state.heading + (leaving ? 0 : input.turn) * TURN_RATE_RAD_PER_S * (aloft ? AIR_STEER : 1) * dt;
  const wanted = GAIT_SPEED_MPS[gait];
  // Nothing to push against in the air: it lands at the pace it left at.
  const speed = aloft ? state.speed : wanted > state.speed
    ? Math.min(wanted, state.speed + SPEED_UP * dt)
    : Math.max(wanted, state.speed - PULL_UP * dt);
  // forward = (sin(heading), 0, cos(heading)), the convention terminalVelocityRuntime's bus and car
  // heading math uses, so a horse and a car agree on what heading 0 faces.
  const reached = speed > 0
    ? slide({ x: state.x + Math.sin(heading) * speed * dt, z: state.z + Math.cos(heading) * speed * dt })
    : { x: state.x, z: state.z };
  // Refused ground stops the step but never the turn: a horse held against the water's
  // edge must still be able to turn away from it, and freezing the heading too would
  // leave the rider stuck facing the sea with no way out.
  const blocked = speed > 0 && !canStandAt(reached);
  const x = blocked ? state.x : reached.x;
  const z = blocked ? state.z : reached.z;
  // Up against a wall it is not cantering, whatever is asked of it: the speed is what the
  // legs are moved by, and they would gallop on the spot.
  const made = dt > 0 ? Math.max(0, (x - state.x) * Math.sin(heading) + (z - state.z) * Math.cos(heading)) / dt : speed;
  const ground = terrainHeightAt({ x, z });
  let y = ground;
  if (vy !== null) {
    y = state.y + vy * dt;
    vy -= HORSE.jump.gravity * dt;
    if (y <= ground && vy <= 0) {
      y = ground;
      vy = null;
      landed = 0;
    }
    y = Math.max(y, ground);
  } else if (state.y - ground > DROP_OFF && speed > 0) {
    y = state.y;
    vy = 0;
  }
  return { ...state, gait, x, z, y, heading, speed: Math.min(speed, made), vy, landed };
}
