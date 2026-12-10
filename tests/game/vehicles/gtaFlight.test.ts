import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  bodyHeading,
  createFlightState,
  NO_CONTROLS,
  stepAirplane,
  stepHelicopter,
  type GtaVehicleControls,
} from '@/game/vehicles/gtaFlight';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { box, collider } from '@/physics/types';
import type { RaycastVehicle } from '@/physics/vehicle';

/**
 * gtaFlight.ts (helicopter attitude flight, airplane lift/throttle) had no tests:
 * its constants are tuned so a helicopter hovers hands-off and a plane stalls slow,
 * and only arithmetic pins that down (gtaFlight.ts header).
 */

const GRAVITY = 9.81;
const DT = 1 / 60;
const controls = (over: Partial<GtaVehicleControls> = {}): GtaVehicleControls => ({ ...NO_CONTROLS, ...over });

function aircraft(): RigidBody {
  return createBody({ id: 'aircraft', colliders: [collider(box(0.5, 0.5, 0.5))], mass: 1000 });
}

function flyHelicopter(seconds: number, input: GtaVehicleControls, piloted = true): { body: RigidBody; state: ReturnType<typeof createFlightState> } {
  const body = aircraft();
  const state = createFlightState();
  const spin = new THREE.Quaternion();
  for (let step = 0; step < Math.round(seconds / DT); step += 1) {
    body.linearVelocity.y -= GRAVITY * DT; // what the physics step would add
    stepHelicopter(body, input, state, piloted, GRAVITY, DT);
    const w = body.angularVelocity;
    const angle = w.length() * DT;
    if (angle > 0) {
      spin.setFromAxisAngle(w.clone().normalize(), angle);
      body.quaternion.premultiply(spin).normalize();
    }
  }
  return { body, state };
}

describe('bodyHeading', () => {
  it('reads forward +z as heading 0 and a quarter turn as π/2', () => {
    const body = aircraft();
    expect(bodyHeading(body)).toBeCloseTo(0, 6);
    body.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    expect(bodyHeading(body)).toBeCloseTo(Math.PI / 2, 6);
    body.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
    expect(Math.abs(bodyHeading(body))).toBeCloseTo(Math.PI, 6);
  });
});

describe('stepHelicopter', () => {
  it('spools the engine up while piloted and down after, never past its stops', () => {
    const up = flyHelicopter(3, NO_CONTROLS);
    expect(up.state.enginePower).toBe(1);
    const body = aircraft();
    const state = createFlightState();
    state.enginePower = 1;
    for (let s = 0; s < 10; s += 1) stepHelicopter(body, NO_CONTROLS, state, false, GRAVITY, DT);
    expect(state.enginePower).toBeLessThan(1);
    expect(state.enginePower).toBeGreaterThanOrEqual(0);
    for (let s = 0; s < 60 * 10; s += 1) stepHelicopter(body, NO_CONTROLS, state, false, GRAVITY, DT);
    expect(state.enginePower).toBe(0);
  });

  it('hovers hands-off once spooled: rotor thrust holds the weight', () => {
    const { body } = flyHelicopter(6, NO_CONTROLS);
    // Hands off: no climb, no sink, no drift — the attitude hold with no lean.
    expect(Math.abs(body.linearVelocity.y)).toBeLessThan(0.5);
    expect(Math.abs(body.linearVelocity.x)).toBeLessThan(0.5);
    expect(Math.abs(body.linearVelocity.z)).toBeLessThan(0.5);
  });

  it('climbs on collective and sinks on down collective, capped by damping', () => {
    const up = flyHelicopter(4, controls({ climb: 1 }));
    expect(up.body.linearVelocity.y).toBeGreaterThan(2);
    expect(up.body.linearVelocity.y).toBeLessThan(10);
    const down = flyHelicopter(4, controls({ climb: -1 }));
    expect(down.body.linearVelocity.y).toBeLessThan(-2);
  });

  it('leans into travel on forward stick, further on boost (the dash)', () => {
    const cruise = flyHelicopter(3, controls({ forward: 1 }));
    const dash = flyHelicopter(3, controls({ forward: 1, boost: true }));
    expect(cruise.body.linearVelocity.z).toBeGreaterThan(1);
    expect(dash.body.linearVelocity.z).toBeGreaterThan(cruise.body.linearVelocity.z);
  });

  it('turns its held heading with the turn stick', () => {
    const { state } = flyHelicopter(2, controls({ turn: 1 }));
    // 1.5 rad/s for two seconds: the held heading turns at the configured rate.
    expect(state.yaw).toBeGreaterThan(2.5);
    expect(state.yaw).toBeLessThan(3.1);
  });

  it('does nothing at zero power but re-syncs its held heading to the body', () => {
    const body = aircraft();
    body.quaternion.setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.0);
    const state = createFlightState(0);
    stepHelicopter(body, controls({ turn: 1, climb: 1 }), state, false, GRAVITY, DT);
    expect(state.yaw).toBeCloseTo(1.0, 6);
    expect(body.linearVelocity.length()).toBe(0);
  });
});

describe('stepAirplane', () => {
  function flyPlane(seconds: number, input: GtaVehicleControls, piloted = true, speedZ = 0): RigidBody {
    const body = aircraft();
    body.linearVelocity.z = speedZ;
    const state = createFlightState();
    for (let step = 0; step < Math.round(seconds / DT); step += 1) {
      stepAirplane(body, null, input, state, piloted, DT);
    }
    return body;
  }

  it('spools the engine and runs the throttle up only while piloted with boost', () => {
    const body = aircraft();
    const state = createFlightState();
    for (let s = 0; s < 5 * 60; s += 1) stepAirplane(body, null, controls({ boost: true }), state, true, DT);
    expect(state.enginePower).toBe(1);
    expect(state.throttle).toBe(1);
    // Hands off the boost: throttle runs back down.
    for (let s = 0; s < 5 * 60; s += 1) stepAirplane(body, null, NO_CONTROLS, state, true, DT);
    expect(state.throttle).toBeLessThan(0.2);
  });

  it('accelerates toward flying speed on full throttle', () => {
    const body = flyPlane(6, controls({ boost: true }));
    // Past liftSpeed (30 m/s) in six seconds of full thrust, drag-capped below ~90.
    expect(body.linearVelocity.z).toBeGreaterThan(30);
    expect(body.linearVelocity.z).toBeLessThan(95);
  });

  it('gains no thrust unpiloted, engine spooled down', () => {
    const body = flyPlane(3, controls({ boost: true }), false);
    expect(body.linearVelocity.z).toBeLessThan(1);
  });

  it('the airbrake bites: braking at speed slows faster than coasting', () => {
    const coasting = flyPlane(1, NO_CONTROLS, true, 25);
    const braking = flyPlane(1, controls({ brake: true }), true, 25);
    expect(braking.linearVelocity.z).toBeLessThan(coasting.linearVelocity.z);
  });

  it('control surfaces do nothing below the authority floor', () => {
    const body = aircraft();
    body.angularVelocity.set(0.4, 0, 0.2);
    const before = body.angularVelocity.clone();
    const state = createFlightState();
    state.enginePower = 1;
    // Stationary: airspeed 0 is below controlFloor (8), so rates are untouched.
    stepAirplane(body, null, controls({ forward: -1, turn: 1 }), state, true, DT);
    expect(body.angularVelocity.x).toBeCloseTo(before.x, 6);
    expect(body.angularVelocity.z).toBeCloseTo(before.z, 6);
  });

  it('steers the nose wheel and brakes on the ground through the gear', () => {
    const calls = { steer: NaN, engine: NaN, brake: NaN };
    const gear = {
      wheels: [{ grounded: true }],
      setSteering: (v: number) => { calls.steer = v; },
      setEngineForce: (v: number) => { calls.engine = v; },
      setBrake: (v: number) => { calls.brake = v; },
    } as unknown as RaycastVehicle;
    const body = aircraft();
    const state = createFlightState();
    stepAirplane(body, gear, controls({ turn: 1, brake: true }), state, true, DT);
    expect(calls.steer).toBeGreaterThan(0); // nose-wheel lock follows the turn stick
    expect(calls.engine).toBe(0);
    expect(calls.brake).toBeGreaterThan(0);
  });

  it('locks the wheel brake when nobody is at the controls', () => {
    let brake = NaN;
    const gear = {
      wheels: [{ grounded: false }],
      setSteering: () => undefined,
      setEngineForce: () => undefined,
      setBrake: (v: number) => { brake = v; },
    } as unknown as RaycastVehicle;
    const body = aircraft();
    stepAirplane(body, gear, NO_CONTROLS, createFlightState(), false, DT);
    expect(brake).toBeGreaterThan(1000);
  });
});
