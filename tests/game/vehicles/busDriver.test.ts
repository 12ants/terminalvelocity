import { describe, expect, it } from 'vitest';
import {
  canTalkToDriver, DRIVER_FIRST_HINT, DRIVER_TALK_HINT, DRIVER_TALK_RADIUS, drivingHint, isWithinDriverReach, waitsAtRouteEnd,
} from '@/game/vehicles/busDriver';
import { BUS_DOOR_HINT } from '@/game/vehicles/busExit';
import {
  BUS_DRIVER_POSITION, BUS_FRONT_COLLIDERS, BUS_RIDER_RADIUS, BUS_SEAT_COLLIDERS, clampToBusFloor, resolveAgainstBusInterior,
} from '@/game/vehicles/busModel';
import { MOVEMENT, SIMULATION } from '@/game/gameplayConfig';
import { RIDING_HINT } from '@/game/camera/openingCinematic';

/** Where a ride boards the rider (terminalVelocityRuntime's BUS_SEAT_OFFSET). */
const BOARDING_SEAT = { x: 0, z: 1.5 };

/** The runtime's riding step, tick by tick, straight ahead along a bus-local heading. */
function walkRider(start: { x: number; z: number }, heading: number, seconds: number, pace = MOVEMENT.personWalkSpeed) {
  const dt = SIMULATION.fixedDt;
  const clamped = clampToBusFloor(start.x, start.z);
  let at = resolveAgainstBusInterior(clamped.x, clamped.z, BUS_RIDER_RADIUS);
  for (let tick = 0; tick < seconds / dt; tick += 1) {
    const step = clampToBusFloor(at.x + Math.sin(heading) * pace * dt, at.z + Math.cos(heading) * pace * dt);
    at = resolveAgainstBusInterior(step.x, step.z, BUS_RIDER_RADIUS);
  }
  return at;
}

const toDriver = (at: { x: number; z: number }) => Math.hypot(at.x - BUS_DRIVER_POSITION.x, at.z - BUS_DRIVER_POSITION.z);

describe('the driver is within reach', () => {
  it('at the head of the aisle, which a rider walking forward from the boarding seat ends up at', () => {
    const end = walkRider(BOARDING_SEAT, 0, 8);
    expect(isWithinDriverReach(end)).toBe(true);
    // With room to spare, so the prompt does not hang on the last centimetre of a push
    // into the wall.
    expect(DRIVER_TALK_RADIUS - toDriver(end)).toBeGreaterThan(0.3);
  });

  it('from wherever across the aisle between the seats the walk forward starts', () => {
    // Level with a row, where the seats leave the aisle its narrowest.
    for (const x of [-0.55, -0.3, 0, 0.3, 0.55]) {
      expect(isWithinDriverReach(walkRider({ x, z: 0.75 }, 0, 6))).toBe(true);
    }
  });

  it('only at the head of the aisle, past the front row of seats', () => {
    const frontRow = Math.max(...BUS_SEAT_COLLIDERS.map((seat) => seat.maxZ));
    // Sampled over everything the aisle clamp allows: in reach only past the front row,
    // and in reach somewhere at all.
    let reachable = 0;
    for (let z = -5.3; z <= 5.3; z += 0.05) {
      for (let x = -0.55; x <= 0.55; x += 0.05) {
        if (!isWithinDriverReach({ x, z })) continue;
        expect(z).toBeGreaterThan(frontRow + 0.1);
        const settled = resolveAgainstBusInterior(x, z, BUS_RIDER_RADIUS);
        if (Math.abs(settled.x - x) < 1e-9 && Math.abs(settled.z - z) < 1e-9) reachable += 1;
      }
    }
    expect(reachable).toBeGreaterThan(10);
  });

  it('not from the boarding seat, and out to the radius on the floor', () => {
    expect(isWithinDriverReach(BOARDING_SEAT)).toBe(false);
    expect(isWithinDriverReach({ x: BUS_DRIVER_POSITION.x, z: BUS_DRIVER_POSITION.z - DRIVER_TALK_RADIUS + 0.01 })).toBe(true);
    expect(isWithinDriverReach({ x: BUS_DRIVER_POSITION.x, z: BUS_DRIVER_POSITION.z - DRIVER_TALK_RADIUS - 0.01 })).toBe(false);
  });

  it('from outside the cab, whose collider is what stops the rider short of the seat', () => {
    // The nearest the rider gets: pressed against the side of the cab, level with the seat.
    const end = walkRider({ x: 0, z: BUS_DRIVER_POSITION.z }, Math.PI / 2, 4);
    expect(end.x).toBeCloseTo(BUS_FRONT_COLLIDERS[2].minX - BUS_RIDER_RADIUS, 6);
    expect(toDriver(end)).toBeGreaterThan(0.6);
  });
});

describe('canTalkToDriver', () => {
  const near = { x: 0, z: 3.4 };
  it('is true aboard a driving bus, inside, near the driver, outside freecam', () => {
    expect(canTalkToDriver('bus', 'driving', true, 'chase', near)).toBe(true);
    expect(canTalkToDriver('bus', 'driving', true, 'cinematic', near)).toBe(true);
  });

  it('is false for any one of those missing', () => {
    expect(canTalkToDriver('foot', 'driving', true, 'chase', near)).toBe(false);
    expect(canTalkToDriver('bus', 'braking', true, 'chase', near)).toBe(false);
    expect(canTalkToDriver('bus', 'door-opening', true, 'chase', near)).toBe(false);
    expect(canTalkToDriver('bus', 'driving', false, 'chase', near)).toBe(false);
    expect(canTalkToDriver('bus', 'driving', true, 'freecam', near)).toBe(false);
    expect(canTalkToDriver('bus', 'driving', true, 'chase', BOARDING_SEAT)).toBe(false);
  });
});

describe('waitsAtRouteEnd', () => {
  it('until the errand is told and the talk is over, and never on another ride', () => {
    expect(waitsAtRouteEnd('due', false)).toBe(true);
    expect(waitsAtRouteEnd('told', true)).toBe(true);
    expect(waitsAtRouteEnd('told', false)).toBe(false);
    expect(waitsAtRouteEnd('none', true)).toBe(false);
  });
});

describe('drivingHint', () => {
  it('sends the rider to the driver, not the door, while his errand is due', () => {
    expect(drivingHint('released', false, false, true)).toBe(DRIVER_FIRST_HINT);
    expect(drivingHint('released', true, false, true)).toBe(DRIVER_TALK_HINT);
    expect(drivingHint('released', false, false, true, true)).toBeNull();
    expect(drivingHint('holding', false, false, true)).toBeNull();
  });

  it('says E · TALK TO DRIVER while the prompt is up', () => {
    expect(DRIVER_TALK_HINT).toBe('E · TALK TO DRIVER');
    expect(drivingHint('released', true)).toBe(DRIVER_TALK_HINT);
    expect(drivingHint('idle', true)).toBe(DRIVER_TALK_HINT);
  });

  it('says how to get off otherwise', () => {
    expect(drivingHint('released', false)).toBe(RIDING_HINT);
  });

  it('says nothing during the opening hold, even with the driver in reach', () => {
    expect(drivingHint('holding', true)).toBeNull();
    expect(drivingHint('holding', false)).toBeNull();
    expect(drivingHint('holding', false, true)).toBeNull();
  });

  it('names E at the door, where the GET OFF button is up', () => {
    expect(drivingHint('released', false, true)).toBe(BUS_DOOR_HINT);
    expect(BUS_DOOR_HINT).toBe('E · GET OFF');
    // The driver's prompt wins if both were ever up; they are metres apart in practice.
    expect(drivingHint('released', true, true)).toBe(DRIVER_TALK_HINT);
  });
});
