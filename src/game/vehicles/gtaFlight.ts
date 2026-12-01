/**
 * How the helicopter and the airplane fly: the per-tick forces gta11's Sketchbook applied
 * in its Cannon `preStep`, rewritten for this game's rigid bodies.
 *
 * Both work the way Sketchbook's did, on the body's velocities directly, once per fixed
 * tick before the physics step. The solver still owns contact, so an aircraft lands on its
 * skids or wheels, scrapes along a wall and comes to rest on a roof like anything else.
 *
 * Two departures, both for a keyboard and a thumb stick rather than a flight stick:
 *
 * - The helicopter is flown by attitude, not by rate. The stick asks for a lean, the body
 *   is steered to it, and letting go levels it. Sketchbook's rate controls needed constant
 *   correction to hover, which on a phone nobody can give.
 * - The airplane gets lift as a function of airspeed, and airflow that damps any motion
 *   across the wing. That is what makes it fly where its nose points, stall when slow, and
 *   turn when banked, without a separate turn model.
 *
 * Convention, as everywhere: forward is +z, up +y, and +x is left.
 */
import * as THREE from 'three';
import type { RigidBody } from '@/physics/rigidBody';
import type { RaycastVehicle } from '@/physics/vehicle';

export interface GtaVehicleControls {
  /** -1..1, W positive. Pitch for an aircraft. */
  forward: number;
  /** -1..1, A positive (left). */
  turn: number;
  /** Shift: the sedan's boost, the airplane's throttle, the helicopter's dash. */
  boost: boolean;
  /** The brake: the sedan's and the airplane's. */
  brake: boolean;
  /** Collective: Space up, X or Q down. */
  climb: number;
}

export const NO_CONTROLS: GtaVehicleControls = { forward: 0, turn: 0, boost: false, brake: false, climb: 0 };

export interface FlightState {
  /** 0..1. Spools up while someone is aboard and down after, as Sketchbook's does, so a
   * helicopter left idling does not hang in the air. */
  enginePower: number;
  /** Airplane only: 0..1. */
  throttle: number;
  /** Helicopter only: the heading it is being held to, radians. */
  yaw: number;
}

export function createFlightState(heading = 0): FlightState {
  return { enginePower: 0, throttle: 0, yaw: heading };
}

const HELICOPTER = {
  spoolUpPerSecond: 0.5,
  spoolDownPerSecond: 0.15,
  /** Lean the stick asks for, radians. The lean is what drives it along. */
  cruiseLean: 0.42,
  dashLean: 0.62,
  /** How far it banks into a turn, radians. */
  turnBank: 0.22,
  yawRate: 1.5,
  /** Vertical acceleration on full collective, m/s^2. */
  climbAcceleration: 9,
  /** Per-second damping of vertical speed, which caps the climb near 7 m/s. */
  verticalDamping: 1.3,
  /** Per-second damping of horizontal speed, which caps a dash near 40 m/s. */
  horizontalDamping: 0.16,
  /** How hard the body is steered to the attitude asked for: angular speed per radian of
   * error, and how quickly the angular velocity takes it up. */
  attitudeGain: 5,
  attitudeTau: 0.08,
} as const;

const AIRPLANE = {
  spoolUpPerSecond: 0.4,
  spoolDownPerSecond: 0.12,
  throttleUpPerSecond: 0.7,
  throttleDownPerSecond: 0.45,
  /** Thrust at full throttle, m/s^2. Against FORWARD_DRAG it gives about 80 m/s. */
  thrust: 16,
  forwardDrag: 0.0025,
  /** Airspeed at which the wing carries the airplane's weight. */
  liftSpeed: 30,
  /** Lift with the stick right back, as a multiple of the weight. */
  maxLiftFactor: 1.6,
  /** Per-second damping of motion across the wing, at full airflow. */
  crossflowDamping: 2.2,
  sideslipDamping: 2.6,
  pitchRate: 1.3,
  rollRate: 1.8,
  yawRate: 0.35,
  /** Roll rate per unit of bank that levels the wings when the stick is centred. */
  levelling: 0.6,
  /** Airspeed below which the control surfaces do nothing, and above which they have full
   * authority. */
  controlFloor: 8,
  controlFull: 26,
  /** Turns the nose into the airflow, per second, at full authority. */
  weathervane: 1.8,
  rateTau: 0.12,
  airbrake: 0.6,
  /** Nose wheel lock on the ground, radians. */
  maxSteer: 0.45,
  wheelBrake: 9000,
  rollingResistance: 60,
} as const;

const _forward = new THREE.Vector3();
const _up = new THREE.Vector3();
const _left = new THREE.Vector3();
const _target = new THREE.Vector3();
const _rates = new THREE.Vector3();
const _desired = new THREE.Quaternion();
const _error = new THREE.Quaternion();
const _inverse = new THREE.Quaternion();
const _cross = new THREE.Vector3();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

/** Brings the engine toward full while someone is at the controls, and off after. */
function spoolEngine(state: FlightState, piloted: boolean, upPerSecond: number, downPerSecond: number, dt: number): void {
  state.enginePower = piloted
    ? Math.min(1, state.enginePower + upPerSecond * dt)
    : Math.max(0, state.enginePower - downPerSecond * dt);
}

/** The body's heading on the ground plane, in the (sin h, cos h) convention. */
export function bodyHeading(body: RigidBody): number {
  _forward.set(0, 0, 1).applyQuaternion(body.quaternion);
  return Math.atan2(_forward.x, _forward.z);
}

function steerAngularVelocity(body: RigidBody, target: THREE.Vector3, tau: number, authority: number, dt: number): void {
  body.angularVelocity.lerp(target, (1 - Math.exp(-dt / tau)) * authority);
}

export function stepHelicopter(
  body: RigidBody,
  controls: GtaVehicleControls,
  state: FlightState,
  piloted: boolean,
  gravity: number,
  dt: number,
): void {
  spoolEngine(state, piloted, HELICOPTER.spoolUpPerSecond, HELICOPTER.spoolDownPerSecond, dt);
  const power = state.enginePower;
  if (power <= 0) {
    state.yaw = bodyHeading(body);
    return;
  }
  _up.set(0, 1, 0).applyQuaternion(body.quaternion);

  // Rotor thrust along the mast, enough to hold the weight however far it leans, so the
  // lean turns into travel rather than into a fall. Capped where the mast is near flat,
  // or a tumbling helicopter would be fired sideways.
  const hold = (gravity / Math.max(0.45, _up.y)) * power;
  body.linearVelocity.addScaledVector(_up, hold * dt);
  body.linearVelocity.y += controls.climb * HELICOPTER.climbAcceleration * power * dt;
  body.linearVelocity.y *= Math.exp(-HELICOPTER.verticalDamping * power * dt);
  const horizontal = Math.exp(-HELICOPTER.horizontalDamping * power * dt);
  body.linearVelocity.x *= horizontal;
  body.linearVelocity.z *= horizontal;

  // The heading it is held to drifts with the body when something knocks it round, so a
  // collision does not leave the controls fighting to undo it.
  const actual = bodyHeading(body);
  const drift = Math.atan2(Math.sin(actual - state.yaw), Math.cos(actual - state.yaw));
  if (Math.abs(drift) > 0.6) state.yaw = actual;
  state.yaw += controls.turn * HELICOPTER.yawRate * dt;

  const lean = controls.boost ? HELICOPTER.dashLean : HELICOPTER.cruiseLean;
  // Rotating about +x tips the nose down; about +z rolls the top to the right (-x).
  _euler.set(controls.forward * lean, state.yaw, -controls.turn * HELICOPTER.turnBank, 'YXZ');
  _desired.setFromEuler(_euler);
  // The rotation still to make, in world space: desired times the inverse of current.
  _error.copy(_desired).multiply(_inverse.copy(body.quaternion).invert());
  if (_error.w < 0) _error.set(-_error.x, -_error.y, -_error.z, -_error.w);
  const angle = 2 * Math.acos(Math.min(1, _error.w));
  const sine = Math.sqrt(Math.max(0, 1 - _error.w * _error.w));
  if (sine > 1e-6) _target.set(_error.x / sine, _error.y / sine, _error.z / sine).multiplyScalar(angle * HELICOPTER.attitudeGain);
  else _target.set(0, 0, 0);
  steerAngularVelocity(body, _target, HELICOPTER.attitudeTau, power, dt);
}

export function stepAirplane(
  body: RigidBody,
  gear: RaycastVehicle | null,
  controls: GtaVehicleControls,
  state: FlightState,
  piloted: boolean,
  dt: number,
): void {
  spoolEngine(state, piloted, AIRPLANE.spoolUpPerSecond, AIRPLANE.spoolDownPerSecond, dt);
  const throttleWanted = piloted && controls.boost ? 1 : 0;
  state.throttle = throttleWanted > state.throttle
    ? Math.min(throttleWanted, state.throttle + AIRPLANE.throttleUpPerSecond * dt)
    : Math.max(throttleWanted, state.throttle - AIRPLANE.throttleDownPerSecond * dt);

  _forward.set(0, 0, 1).applyQuaternion(body.quaternion);
  _up.set(0, 1, 0).applyQuaternion(body.quaternion);
  _left.set(1, 0, 0).applyQuaternion(body.quaternion);
  const velocity = body.linearVelocity;
  const airspeed = velocity.dot(_forward);
  const climbAcross = velocity.dot(_up);
  const slip = velocity.dot(_left);
  const airflow = Math.min(1, Math.max(0, airspeed) / AIRPLANE.liftSpeed) ** 2;

  velocity.addScaledVector(_forward, state.throttle * state.enginePower * AIRPLANE.thrust * dt);
  const braking = piloted && controls.brake;
  const drag = AIRPLANE.forwardDrag * airspeed * Math.abs(airspeed) + (braking ? AIRPLANE.airbrake * Math.max(0, airspeed) * airflow : 0);
  velocity.addScaledVector(_forward, -drag * dt);
  // Lift rises with the square of airspeed up to the weight and no further, so level
  // flight stays level: past the weight it had the airplane climbing on its own, the nose
  // following the climb, until it looped. Pulling back is what buys the extra.
  const pull = piloted ? Math.max(0, -controls.forward) : 0;
  const lift = 9.81 * airflow * (1 + pull * (AIRPLANE.maxLiftFactor - 1));
  velocity.addScaledVector(_up, lift * dt);
  velocity.addScaledVector(_up, -climbAcross * (1 - Math.exp(-AIRPLANE.crossflowDamping * airflow * dt)));
  velocity.addScaledVector(_left, -slip * (1 - Math.exp(-AIRPLANE.sideslipDamping * airflow * dt)));

  const grounded = !!gear && gear.wheels.some((wheel) => wheel.grounded);
  if (gear) {
    gear.setSteering(grounded && piloted ? controls.turn * AIRPLANE.maxSteer : 0);
    gear.setEngineForce(0);
    gear.setBrake(braking || !piloted ? AIRPLANE.wheelBrake : AIRPLANE.rollingResistance);
  }

  const authority = Math.min(1, Math.max(0, (airspeed - AIRPLANE.controlFloor) / (AIRPLANE.controlFull - AIRPLANE.controlFloor)));
  if (authority <= 0) return;
  const stickRoll = piloted ? controls.turn : 0;
  const stickPitch = piloted ? controls.forward : 0;
  // On the wheels only the elevator works: a takeoff rotation, not a roll into the tarmac.
  const roll = grounded ? 0 : -stickRoll * AIRPLANE.rollRate - (stickRoll === 0 ? _left.y * AIRPLANE.levelling : 0);
  _rates.set(stickPitch * AIRPLANE.pitchRate, grounded ? 0 : stickRoll * AIRPLANE.yawRate, roll);
  _target.copy(_rates).applyQuaternion(body.quaternion);
  // Weathervaning: the tail turns the nose toward where the airplane is actually going.
  if (velocity.lengthSq() > 1) {
    const heading = _rates.copy(velocity).normalize();
    _target.addScaledVector(_cross.copy(_forward).cross(heading), AIRPLANE.weathervane);
  }
  steerAngularVelocity(body, _target, AIRPLANE.rateTau, authority, dt);
}
