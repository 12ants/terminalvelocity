import { describe, expect, it } from 'vitest';
import { createSedanState, isCarBraking, SEDAN_TUNE, sedanForces } from '@/game/vehicles/gtaSedanPhysics';
import { NO_CONTROLS } from '@/game/vehicles/gtaFlight';

describe('gta sedan handling', () => {
  it('interrupts torque while changing through five forward gears', () => {
    const state = createSedanState();
    const output = sedanForces(state, 5.8, { ...NO_CONTROLS, forward: 1 }, 1 / 60);
    expect(state.gear).toBe(2); expect(output.engine).toBe(0);
    let engine = 0;
    for (let i = 0; i < 20; i++) engine = sedanForces(state, 6, { ...NO_CONTROLS, forward: 1 }, 1 / 60).engine;
    expect(engine).toBeGreaterThan(0);
    for (let i = 0; i < 120; i++) sedanForces(state, 25, { ...NO_CONTROLS, forward: 1 }, 1 / 60);
    expect(state.gear).toBe(5);
  });
  it('brakes before reversing and applies a handbrake without drive torque', () => {
    const state = createSedanState();
    expect(sedanForces(state, 8, { ...NO_CONTROLS, forward: -1 }, 1 / 60).brake).toBeGreaterThan(0);
    expect(sedanForces(state, 0, { ...NO_CONTROLS, forward: -1 }, 1 / 60).engine).toBeLessThan(0);
    const stopped = sedanForces(state, 5, { ...NO_CONTROLS, forward: 1, brake: true }, 1 / 60);
    expect(stopped.handbrake).toBe(true); expect(stopped.engine).toBe(0);
  });
  it('smooths steering and limits high speed lock', () => {
    const slow = createSedanState(), fast = createSedanState();
    const input = { ...NO_CONTROLS, turn: 1 };
    expect(sedanForces(slow, 0, input, 1 / 60).steer).toBeLessThan(0.1);
    for (let i = 0; i < 120; i++) { sedanForces(slow, 0, input, 1 / 60); sedanForces(fast, 30, input, 1 / 60); }
    expect(slow.steer).toBeGreaterThan(fast.steer * 2);
    expect(fast.steer).toBeGreaterThan(0);
  });
  it('takes another vehicle\'s tune without changing the sedan\'s own', () => {
    const drive = { ...NO_CONTROLS, forward: 1 };
    const own = sedanForces(createSedanState(), 2, drive, 1 / 60);
    expect(sedanForces(createSedanState(), 2, drive, 1 / 60, SEDAN_TUNE)).toEqual(own);
    const heavy = { ...SEDAN_TUNE, engine: 28_000, tops: [0, 3, 6, 9, 12, 15], steerMax: 0.3 };
    expect(sedanForces(createSedanState(), 2, drive, 1 / 60, heavy).engine).toBeGreaterThan(own.engine);
    // Geared shorter: already up a gear at a speed the sedan holds first at.
    const state = createSedanState();
    sedanForces(state, 4, drive, 1 / 60, heavy);
    expect(state.gear).toBe(2);
    // And never steered past its own lock.
    const steering = createSedanState();
    let steer = 0;
    for (let tick = 0; tick < 240; tick += 1) steer = sedanForces(steering, 0, { ...NO_CONTROLS, turn: 1 }, 1 / 60, heavy).steer;
    expect(steer).toBeCloseTo(0.3, 2);
  });
});

describe('car brake detection', () => {
  it('lights the brakes whenever the driver holds the handbrake, moving or at rest', () => {
    expect(isCarBraking(true, 0, 12)).toBe(true);
    expect(isCarBraking(true, 0, -3)).toBe(true);
    expect(isCarBraking(true, 0, 0)).toBe(true);
  });

  it('lights them when throttle opposes rolling motion', () => {
    expect(isCarBraking(false, -1, 8)).toBe(true);
    expect(isCarBraking(false, 1, -4)).toBe(true);
  });

  it('leaves them off for coasting and for reversing proper', () => {
    expect(isCarBraking(false, 0, 12)).toBe(false);
    expect(isCarBraking(false, 1, 12)).toBe(false);
    expect(isCarBraking(false, -1, -4)).toBe(false);
    expect(isCarBraking(false, -1, 0)).toBe(false);
  });
});
