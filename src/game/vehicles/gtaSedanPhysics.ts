import * as THREE from 'three';
import type { RaycastVehicle } from '@/physics/vehicle';
import type { GtaVehicleControls } from './gtaFlight';

export interface SedanState { gear: number; shiftTime: number; steer: number; steerVelocity: number }
export function createSedanState(): SedanState { return { gear: 1, shiftTime: 0, steer: 0, steerVelocity: 0 }; }

/** What differs between two vehicles on this transmission. Forces in newtons, speeds in
 * m/s, angles in radians. */
export interface SedanTune {
  /** Top speed in each gear, from index 1; index 0 is unused. */
  tops: readonly number[];
  /** Drive force in first; each gear above divides it by the root of its number. */
  engine: number;
  reverseEngine: number;
  reverseTop: number;
  /** The brake when the stick is pulled against the way it is rolling. */
  brake: number;
  /** The engine braking with no throttle. */
  coast: number;
  steerMax: number;
  steerSpring: number;
  steerDamping: number;
  /** Air drag, as the per-(m/s) share of momentum shed per second, times the mass. */
  drag: number;
}

/** GTA's five ratios and 0.2s torque cut, scaled to Terminal Velocity's 1250kg chassis. */
export const SEDAN_TUNE: SedanTune = {
  tops: [0, 6, 11, 16, 21, 26],
  engine: 14_000,
  reverseEngine: 4_400,
  reverseTop: 8,
  brake: 22_000,
  coast: 900,
  steerMax: 0.55,
  steerSpring: 100,
  steerDamping: 18,
  drag: 0.42,
};

export function sedanForces(state: SedanState, speed: number, input: GtaVehicleControls, dt: number, tune: SedanTune = SEDAN_TUNE) {
  const tops = tune.tops;
  const boost = input.boost ? 1.6 : 1;
  state.shiftTime = Math.max(0, state.shiftTime - dt);
  if (state.shiftTime === 0 && input.forward >= 0) {
    const previous = state.gear;
    if (speed > tops[state.gear] * boost * 0.92 && state.gear < 5) state.gear++;
    else if (state.gear > 1 && speed < tops[state.gear - 1] * boost * 0.65) state.gear--;
    if (state.gear !== previous) state.shiftTime = 0.2;
  }
  const reversing = input.forward < 0;
  const opposing = (reversing && speed > 0.5) || (input.forward > 0 && speed < -0.5);
  const limit = reversing ? tune.reverseTop : tops[state.gear] * boost;
  const taper = Math.max(0, 1 - Math.pow(Math.abs(speed) / limit, 3));
  const engine = input.brake || opposing || state.shiftTime > 0 ? 0
    : input.forward * (reversing ? tune.reverseEngine : tune.engine / Math.sqrt(state.gear)) * boost * taper;
  const target = input.turn * tune.steerMax / (1 + Math.abs(speed) * 0.065);
  let remaining = Math.max(0, dt);
  while (remaining > 1e-8) {
    const step = Math.min(remaining, 1 / 120); remaining -= step;
    state.steerVelocity += ((target - state.steer) * tune.steerSpring - state.steerVelocity * tune.steerDamping) * step;
    state.steer = THREE.MathUtils.clamp(state.steer + state.steerVelocity * step, -tune.steerMax, tune.steerMax);
  }
  return { engine, brake: opposing ? tune.brake : Math.abs(input.forward) < 0.01 ? tune.coast : 0, steer: state.steer, handbrake: input.brake };
}

export function stepSedan(vehicle: RaycastVehicle, input: GtaVehicleControls, state: SedanState, dt: number, tune: SedanTune = SEDAN_TUNE): void {
  const forces = sedanForces(state, vehicle.forwardSpeed(), input, dt, tune);
  vehicle.setEngineForce(forces.engine);
  vehicle.setSteering(forces.steer);
  vehicle.setBrake(forces.brake);
  vehicle.setHandbrake(forces.handbrake);
  const velocity = vehicle.chassis.linearVelocity;
  velocity.multiplyScalar(Math.max(0, 1 - tune.drag * velocity.length() * vehicle.chassis.invMass * dt));
}

/**
 * Whether a driven road vehicle's brake lamps should be lit, given the driver's inputs
 * and signed forward speed.
 *
 * Callers gate this on a driver actually being at the wheel, so holding the handbrake
 * (`brake`) lights the brake lamps even at a standstill, while opposing throttle (`S`
 * while rolling forward, or `W` while rolling backward) lights them until the vehicle
 * slows below rolling speed. Coasting does not.
 */
export function isCarBraking(brake: boolean, forward: number, velocity: number): boolean {
  if (brake) return true;
  if (forward < 0 && velocity > 0.5) return true;
  return forward > 0 && velocity < -0.5;
}
