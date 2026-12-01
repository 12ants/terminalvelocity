import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  beginStepIn, beginStepOut, cabinAction, CABIN_DOOR_INSIDE, CABIN_DOOR_OUTSIDE, CABIN_SEAT_STAND, CABIN_WALKABLE,
  INTERIOR_DOORS, interiorDoorTargets, resolveCabinPosition, standingOccupant, stepCabinScript, walkCabin,
} from '@/game/vehicles/winnebagoCabin';

const DT = 1 / 60;
const inside = (x: number, z: number) => CABIN_WALKABLE.some((rect) => (
  x >= rect.minX - 1e-9 && x <= rect.maxX + 1e-9 && z >= rect.minZ - 1e-9 && z <= rect.maxZ + 1e-9
));

describe('the Winnebago cabin floor', () => {
  it('leaves a walkable point where it is and brings any other onto the floor', () => {
    expect(resolveCabinPosition(-0.1, 0.5)).toEqual({ x: -0.1, z: 0.5 });
    for (const [x, z] of [[1.1, 0.5], [-1.1, -0.5], [0, 3.5], [0, -3.9], [0.6, -3], [5, 5]]) {
      const resolved = resolveCabinPosition(x, z);
      expect(inside(resolved.x, resolved.z), `${x},${z}`).toBe(true);
    }
  });

  it('is one connected floor: each part overlaps another', () => {
    const overlaps = (a: number, b: number) => {
      const first = CABIN_WALKABLE[a];
      const second = CABIN_WALKABLE[b];
      return first.minX <= second.maxX && second.minX <= first.maxX && first.minZ <= second.maxZ && second.minZ <= first.maxZ;
    };
    const reached = new Set([0]);
    for (let pass = 0; pass < CABIN_WALKABLE.length; pass += 1) {
      CABIN_WALKABLE.forEach((_, index) => {
        if (!reached.has(index) && [...reached].some((other) => overlaps(index, other))) reached.add(index);
      });
    }
    expect(reached.size).toBe(CABIN_WALKABLE.length);
  });

  it('puts the door and the seat spots on the floor, and E means the nearer of the two', () => {
    expect(inside(CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z)).toBe(true);
    expect(inside(CABIN_SEAT_STAND.x, CABIN_SEAT_STAND.z)).toBe(true);
    expect(cabinAction(CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z)).toBe('exit');
    expect(cabinAction(CABIN_SEAT_STAND.x, CABIN_SEAT_STAND.z)).toBe('sit');
    expect(cabinAction(0, -1)).toBeNull();
    // Over the floor behind the front seats: whichever spot is nearer, and nearly all of it
    // in reach of one or the other.
    let samples = 0;
    let answered = 0;
    for (let x = -0.95; x <= -0.02; x += 0.05) {
      for (let z = 1.6; z <= 2.1; z += 0.05) {
        samples += 1;
        const action = cabinAction(x, z);
        if (!action) continue;
        answered += 1;
        const toSeat = Math.hypot(x - CABIN_SEAT_STAND.x, z - CABIN_SEAT_STAND.z);
        const toDoor = Math.hypot(x - CABIN_DOOR_INSIDE.x, z - CABIN_DOOR_INSIDE.z);
        expect(action).toBe(toSeat <= toDoor ? 'sit' : 'exit');
      }
    }
    expect(answered / samples).toBeGreaterThan(0.9);
    // Not from down the corridor.
    expect(cabinAction(-0.1, 1.2)).toBeNull();
  });

  it('opens an interior door only for a walker standing at it', () => {
    expect(interiorDoorTargets(CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z)).toEqual([0, 0, 0]);
    INTERIOR_DOORS.forEach((door, index) => {
      const at = resolveCabinPosition(door.x, door.z);
      expect(interiorDoorTargets(at.x, at.z)[index]).toBe(1);
    });
  });
});

describe('walking the Winnebago cabin', () => {
  it('walks the corridor from the door to the bedroom without leaving the floor', () => {
    const occupant = standingOccupant(new THREE.Vector3(CABIN_DOOR_INSIDE.x, 0, CABIN_DOOR_INSIDE.z), Math.PI / 2);
    // Across to the corridor, then down it to the rear.
    for (let tick = 0; tick < 120; tick += 1) walkCabin(occupant, Math.PI / 2, Math.PI / 2, 1.5 * DT, DT);
    for (let tick = 0; tick < 400; tick += 1) {
      walkCabin(occupant, Math.PI, Math.PI, 1.5 * DT, DT);
      expect(inside(occupant.position.x, occupant.position.z)).toBe(true);
    }
    expect(occupant.position.z).toBeLessThan(-2);
    expect(occupant.position.y).toBe(0);
    // Pressed against the end of the floor, the stride stops.
    expect(occupant.speed).toBeLessThan(0.01);
  });

  it('steps in from the road: to the door as it opens, up over the sill, door shut behind', () => {
    const start = new THREE.Vector3(-2.6, -0.69, 1.2);
    const occupant = beginStepIn(start, 0);
    expect(occupant.doorTarget).toBe(1);
    let highestBeforeSill = Number.NEGATIVE_INFINITY;
    for (let tick = 0; tick < 600 && occupant.phase === 'steppingIn'; tick += 1) {
      stepCabinScript(occupant, DT);
      if (occupant.position.x < CABIN_DOOR_OUTSIDE.x + 0.01) highestBeforeSill = Math.max(highestBeforeSill, occupant.position.y);
    }
    expect(occupant.phase).toBe('walking');
    expect(occupant.doorTarget).toBe(0);
    expect(occupant.position.x).toBeCloseTo(CABIN_DOOR_INSIDE.x, 5);
    expect(occupant.position.z).toBeCloseTo(CABIN_DOOR_INSIDE.z, 5);
    expect(occupant.position.y).toBeCloseTo(0, 5);
    // Still on the ground until it is at the door.
    expect(highestBeforeSill).toBeCloseTo(-0.69, 5);
    // Facing the way it walked in: across the cabin.
    expect(Math.sin(occupant.heading)).toBeGreaterThan(0.9);
  });

  it('steps out onto the ground beside the door, and only from walking', () => {
    const occupant = standingOccupant(new THREE.Vector3(-0.1, 0, 0.4), 0);
    expect(beginStepOut(occupant, -0.7)).toBe(true);
    expect(beginStepOut(occupant, -0.7)).toBe(false);
    expect(occupant.doorTarget).toBe(1);
    for (let tick = 0; tick < 900 && occupant.phase === 'steppingOut'; tick += 1) stepCabinScript(occupant, DT);
    expect(occupant.phase).toBe('outside');
    expect(occupant.doorTarget).toBe(0);
    expect(occupant.position.x).toBeCloseTo(CABIN_DOOR_OUTSIDE.x, 5);
    expect(occupant.position.y).toBeCloseTo(-0.7, 5);
  });

  it('gives the door its beat even from right beside it', () => {
    const occupant = standingOccupant(new THREE.Vector3(CABIN_DOOR_INSIDE.x, 0, CABIN_DOOR_INSIDE.z), 0);
    beginStepOut(occupant, -0.7);
    for (let tick = 0; tick < 20; tick += 1) stepCabinScript(occupant, DT);
    // A third of a second in, still inside: the door has not finished swinging.
    expect(occupant.position.x).toBeCloseTo(CABIN_DOOR_INSIDE.x, 5);
  });

  it('ends a scripted walk on the same pose whatever the tick length', () => {
    const fine = beginStepIn(new THREE.Vector3(-2.4, -0.69, 2.2), 1);
    const coarse = beginStepIn(new THREE.Vector3(-2.4, -0.69, 2.2), 1);
    for (let tick = 0; tick < 2000; tick += 1) stepCabinScript(fine, 1 / 240);
    for (let tick = 0; tick < 100; tick += 1) stepCabinScript(coarse, 1 / 12);
    expect(coarse.phase).toBe('walking');
    expect(coarse.position.distanceTo(fine.position)).toBeLessThan(1e-6);
  });
});
