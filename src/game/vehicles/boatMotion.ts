/**
 * How a boat goes: one fixed tick of floating, steering and running aground, before the
 * physics step.
 *
 * Works on the body's velocities directly, as gtaFlight.ts does. The solver still owns what
 * boats bump into (each other, a bridge's piers), but not the shore: the physics ground runs
 * on under the water at the water's own level, and a quay's height is carried a few metres
 * out over it, so a hull left to that ground would sit on it like a car. What stops a boat
 * is the water itself running out under a point of its hull.
 *
 * Convention, as everywhere: forward is +z, up +y, and +x is left.
 */
import * as THREE from 'three';
import type { RigidBody } from '@/physics/rigidBody';
import type { GtaVehicleControls } from './gtaFlight';
import type { BoatModel } from './boatCatalog';

export interface BoatWater {
  surface: number;
  depth: number;
}

/** What the runtime tells a boat of the world. */
export interface BoatWorld {
  /** The water a hull could float in at a point, or null: land, or a jetty over the water. */
  waterAt(x: number, z: number): BoatWater | null;
  groundAt(x: number, z: number, maxHeight: number): number;
  /** The simulation's clock, seconds: the swell is a function of it and of nothing else. */
  now: number;
}

export interface BoatState {
  model: BoatModel;
  throttle: number;
  /** Turning, rad/s, port positive. */
  yawRate: number;
  /** Hull points with no water under them at the last look, and the way back to water. */
  aground: number;
  offX: number;
  offZ: number;
  /** The level it floats at, or lies on when it is out of the water altogether. */
  level: number;
  beached: boolean;
  lookedX: number;
  lookedZ: number;
  lookedHeading: number;
  /** How far the oars are through their strokes, radians. */
  stroke: number;
  /** Somebody is at them. */
  rowed: boolean;
  /** Ticks since the last look. */
  stale: number;
}

export function createBoatState(model: BoatModel): BoatState {
  return {
    model, throttle: 0, yawRate: 0, aground: 0, offX: 0, offZ: 0, level: 0, beached: false,
    lookedX: Infinity, lookedZ: Infinity, lookedHeading: 0, stroke: 0, rowed: false, stale: 0,
  };
}

/** Shift, as a share more thrust: a quarter more speed once the drag has caught up. */
const BOOST = 1.55;
const REVERSE_SHARE = 0.4;
/** Speed at which the rudder bites fully, m/s. Below it the propeller's wash still turns her. */
const STEERAGE = 3.5;
/** Per second: how fast a hull stops sliding sideways, which is what makes it carve wide. */
const SIDESLIP_DAMPING = 1.5;
const BRAKE_DAMPING = 1.1;
/** Slowed by no more than this when nobody drives, per second: she drifts to a stop. */
const DRIFT_DAMPING = 0.6;
const BOW_UP = 0.085;
const BANK = 0.2;
/** Metres moved, or ticks gone by, before the hull asks the map again. A moored boat asks
 * twice a second, not sixty times. */
const LOOK_STEP = 0.2;
const LOOK_TICKS = 30;
/** Strokes: radians a second at full pull, and how much of the thrust comes and goes with
 * them. */
const STROKE_RATE = 3.6;
const STROKE_SURGE = 0.6;
/** A hull longer than this, metres, pitches and turns over by so much less: a small boat's
 * angles at a liner's bow are ten metres up and down. */
const LIVELY_LENGTH = 7;
/** Pushed off a shore at this pace, m/s. */
const PUSH_OFF = 0.45;
/** What it keeps of its speed into a quay. */
const SHORE_BOUNCE = 0.15;
/** Higher than this over its level a boat falls rather than settles. */
const IN_THE_AIR = 0.6;

/** The hull's outline, as shares of half its beam and half its length. */
const OUTLINE: ReadonlyArray<readonly [number, number]> = [
  [0, 1], [0.7, 0.6], [-0.7, 0.6], [0.95, 0], [-0.95, 0], [0.9, -0.95], [-0.9, -0.95],
];

/** Farther apart than this along a long hull, metres, two points of the outline let a jetty in
 * between them. */
const OUTLINE_STEP = 9;
const outlines = new Map<number, ReadonlyArray<readonly [number, number]>>();

/** OUTLINE, with as many points more down the sides as a ship of this length needs. */
function outlineFor(length: number): ReadonlyArray<readonly [number, number]> {
  if (length <= OUTLINE_STEP * 2) return OUTLINE;
  let points = outlines.get(length);
  if (!points) {
    const extra: Array<readonly [number, number]> = [];
    const steps = Math.ceil(length * 0.77 / OUTLINE_STEP);
    for (let step = 1; step < steps; step += 1) {
      const along = -0.95 + (step / steps) * 1.55;
      const half = along < 0.05 ? 0.95 : 0.95 - (along - 0.05) * 0.45;
      extra.push([half, along], [-half, along]);
    }
    outlines.set(length, points = [...OUTLINE, ...extra]);
  }
  return points;
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/**
 * Whether a boat of this size floats at (x, z), with `room` metres to spare all round, and
 * at what level. What a mooring is chosen by, and a boat asked for from the garage.
 */
export function boatFloatsAt(
  model: Pick<BoatModel, 'length' | 'beam' | 'draft'>, x: number, z: number, heading: number,
  waterAt: BoatWorld['waterAt'], room = 0,
): number | null {
  const middle = waterAt(x, z);
  if (!middle || middle.depth < model.draft) return null;
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  for (const [side, along] of outlineFor(model.length)) {
    const localX = side * (model.beam / 2 + room);
    const localZ = along * (model.length / 2 + room);
    const water = waterAt(x + localX * cos + localZ * sin, z - localX * sin + localZ * cos);
    if (!water || water.depth < model.draft) return null;
  }
  return middle.surface;
}

/** Asks the map what is under the hull, and keeps the answer in `state`. */
function lookUnder(state: BoatState, body: RigidBody, heading: number, world: BoatWorld): void {
  const { model } = state;
  const { x, z } = body.position;
  Object.assign(state, { lookedX: x, lookedZ: z, lookedHeading: heading, stale: 0 });
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  let wet = 0;
  let surface = 0;
  let wetX = 0;
  let wetZ = 0;
  let dryX = 0;
  let dryZ = 0;
  let dry = 0;
  for (const [side, along] of outlineFor(model.length)) {
    const localX = side * model.beam / 2;
    const localZ = along * model.length / 2;
    const dx = localX * cos + localZ * sin;
    const dz = -localX * sin + localZ * cos;
    const water = world.waterAt(x + dx, z + dz);
    if (water && water.depth >= model.draft) {
      wet += 1;
      wetX += dx;
      wetZ += dz;
    } else {
      dry += 1;
      dryX += dx;
      dryZ += dz;
    }
    // Aground in the shallows it still lies at the water's level.
    if (water) surface = surface === 0 ? water.surface : Math.max(surface, water.surface);
  }
  const middle = world.waterAt(x, z);
  state.aground = dry;
  state.beached = wet === 0 && !middle;
  state.level = middle?.surface ?? (state.beached
    ? world.groundAt(x, z, body.position.y + 1) + model.draft
    : surface);
  state.offX = 0;
  state.offZ = 0;
  if (dry && wet) {
    const awayX = wetX / wet - dryX / dry;
    const awayZ = wetZ / wet - dryZ / dry;
    const length = Math.hypot(awayX, awayZ);
    if (length > 1e-3) {
      state.offX = awayX / length;
      state.offZ = awayZ / length;
    }
  }
}

export function stepBoat(
  body: RigidBody, input: GtaVehicleControls, state: BoatState, piloted: boolean,
  gravity: number, dt: number, world: BoatWorld,
): void {
  const { model } = state;
  _forward.set(0, 0, 1).applyQuaternion(body.quaternion);
  const heading = Math.atan2(_forward.x, _forward.z);
  state.stale += 1;
  if (state.stale > LOOK_TICKS || Math.hypot(body.position.x - state.lookedX, body.position.z - state.lookedZ) > LOOK_STEP
    || Math.abs(wrap(heading - state.lookedHeading)) > 0.05) lookUnder(state, body, heading, world);

  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  const velocity = body.linearVelocity;
  let ahead = velocity.x * sin + velocity.z * cos;
  let across = velocity.x * cos - velocity.z * sin;

  const drive = piloted && !state.beached;
  const wanted = drive ? THREE.MathUtils.clamp(input.forward, -1, 1) * (input.boost && input.forward > 0 ? BOOST : 1) : 0;
  state.throttle += (wanted - state.throttle) * (1 - Math.exp(-dt / 0.3));
  if (model.oars) state.stroke += (Math.abs(state.throttle) + Math.abs(drive ? input.turn : 0) * 0.5) * STROKE_RATE * dt;
  const pull = model.oars ? 1 + Math.sin(state.stroke) * STROKE_SURGE : 1;
  const thrust = state.throttle * model.acceleration * pull * (state.throttle < 0 ? REVERSE_SHARE : 1);
  // Water's drag goes with the square of the speed, set so full throttle balances at top speed.
  const drag = model.acceleration * ahead * Math.abs(ahead) / (model.topSpeed * model.topSpeed);
  ahead += (thrust - drag) * dt;
  if (!drive || Math.abs(input.forward) < 0.05) ahead *= Math.exp(-DRIFT_DAMPING * dt);
  if (drive && input.brake) ahead *= Math.exp(-BRAKE_DAMPING * dt);
  across *= Math.exp(-SIDESLIP_DAMPING * dt);

  const bite = Math.min(1, Math.abs(ahead) / STEERAGE);
  // Oars turn a boat lying still, one side at a time.
  const wash = Math.max(Math.abs(state.throttle) * 0.45, model.oars ? 0.6 : 0);
  const pace = Math.min(1, Math.abs(ahead) / model.topSpeed);
  // Backing, the stern goes the way the wheel is turned.
  const way = ahead < -0.3 ? -1 : 1;
  const turn = drive ? THREE.MathUtils.clamp(input.turn, -1, 1) * way * Math.max(bite, wash) * model.turnRate * (1 - 0.35 * pace) : 0;
  state.yawRate += (turn - state.yawRate) * (1 - Math.exp(-dt / 0.35));

  velocity.x = ahead * sin + across * cos;
  velocity.z = ahead * cos - across * sin;

  if (state.beached) {
    const held = Math.exp(-4 * dt);
    velocity.x *= held;
    velocity.z *= held;
    state.yawRate *= held;
  } else if (state.aground) {
    if (state.offX || state.offZ) {
      const into = velocity.x * state.offX + velocity.z * state.offZ;
      const off = into < 0 ? Math.max(PUSH_OFF, -into * SHORE_BOUNCE) : Math.max(into, PUSH_OFF);
      velocity.x += state.offX * (off - into);
      velocity.z += state.offZ * (off - into);
    } else {
      velocity.x *= 0.9;
      velocity.z *= 0.9;
    }
  }

  // The swell: small, and out of step from boat to boat by where they lie.
  const phase = body.position.x * 0.13 + body.position.z * 0.17;
  const afloat = state.beached ? 0 : 1;
  const swell = afloat * Math.sin(world.now * 1.1 + phase) * 0.03;
  const level = state.level + swell + afloat * 0.08 * pace * pace;
  const above = body.position.y - level;
  if (above < IN_THE_AIR) {
    // Gravity is still to be added by the step: taken back here, or she floats that much low.
    velocity.y = THREE.MathUtils.clamp(-above * 6, -3, 3) + gravity * dt;
  }

  // Bow up as she climbs onto the plane, down again on it, and over into a turn.
  const climb = pace * Math.exp(1 - 2.2 * pace) * 1.2;
  const lively = Math.min(1, LIVELY_LENGTH / model.length);
  const pitch = lively * -BOW_UP * Math.min(1, climb) * Math.sign(ahead) * Math.min(1, model.topSpeed / 10)
    + lively * afloat * Math.sin(world.now * 0.9 + phase * 1.7) * 0.012;
  const roll = -THREE.MathUtils.clamp(state.yawRate * ahead * 0.035, -BANK, BANK) * lively
    + afloat * Math.sin(world.now * 1.35 + phase * 2.3) * (0.05 / model.beam);
  _target.setFromEuler(_euler.set(pitch, heading, roll, 'YXZ'));
  _error.copy(_target).multiply(_inverse.copy(body.quaternion).invert());
  if (_error.w < 0) _error.set(-_error.x, -_error.y, -_error.z, -_error.w);
  const settle = 1 - Math.exp(-dt / 0.1);
  const { angularVelocity } = body;
  angularVelocity.x += (_error.x * 2 * 5 - angularVelocity.x) * settle;
  angularVelocity.y += (state.yawRate - angularVelocity.y) * settle;
  angularVelocity.z += (_error.z * 2 * 5 - angularVelocity.z) * settle;
}

const _forward = new THREE.Vector3();
const _euler = new THREE.Euler();
const _target = new THREE.Quaternion();
const _inverse = new THREE.Quaternion();
const _error = new THREE.Quaternion();
