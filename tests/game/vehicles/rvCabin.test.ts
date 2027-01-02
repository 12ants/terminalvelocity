import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  beginClimb, beginStepIn, beginStepOut, cabinAction, CABIN_DOOR_INSIDE, CABIN_DOOR_OUTSIDE, CABIN_SEAT_STAND,
  CABIN_WALKABLE, HATCH_SIDE, LADDER_FOOT, onLadder, resolveCabinPosition, ROOF_WALKABLE, ROOF_Y, seenCutAway,
  standingOccupant, stepCabinScript, walkCabin, type CabinOccupant, beginRearClimb, beginRearDescent, REAR_LADDER_FOOT,
} from '@/game/vehicles/rvCabin';

const DT = 1 / 60;
const on = (rects: typeof CABIN_WALKABLE, x: number, z: number) => rects.some((rect) => (
  x >= rect.minX - 1e-9 && x <= rect.maxX + 1e-9 && z >= rect.minZ - 1e-9 && z <= rect.maxZ + 1e-9
));
const inside = (x: number, z: number) => on(CABIN_WALKABLE, x, z);
const standing = (x: number, z: number, heading = 0) => standingOccupant(new THREE.Vector3(x, 0, z), heading);
const settle = (occupant: CabinOccupant, ticks = 1200) => {
  const { phase } = occupant;
  for (let tick = 0; tick < ticks && occupant.phase === phase; tick += 1) stepCabinScript(occupant, DT);
};

describe('the RV\'s floors', () => {
  it('leaves a walkable point where it is and brings any other onto the floor', () => {
    expect(resolveCabinPosition(-0.1, 0.5)).toEqual({ x: -0.1, z: 0.5 });
    for (const [x, z] of [[1.1, 0.5], [-1.1, -0.5], [0, 4.5], [0, -3.9], [5, 5]]) {
      const resolved = resolveCabinPosition(x, z);
      expect(inside(resolved.x, resolved.z), `${x},${z}`).toBe(true);
    }
  });

  it.each([['cabin', CABIN_WALKABLE], ['roof', ROOF_WALKABLE]])('the %s is one connected floor', (_, rects) => {
    const reached = new Set([0]);
    for (let pass = 0; pass < rects.length; pass += 1) {
      rects.forEach((first, index) => {
        if ([...reached].some((other) => {
          const second = rects[other];
          return first.minX <= second.maxX && second.minX <= first.maxX && first.minZ <= second.maxZ && second.minZ <= first.maxZ;
        })) reached.add(index);
      });
    }
    expect(reached.size).toBe(rects.length);
  });

  it('has an aisle a metre wide, less a body, all the way from the seats to the bed', () => {
    for (let z = -2.6; z <= 2.5; z += 0.1) {
      const across = Array.from({ length: 251 }, (_, at) => -1.25 + at * 0.01).filter((x) => inside(x, z)).length * 0.01;
      expect(across).toBeGreaterThan(0.6);
    }
  });
});

describe('what E does in the RV', () => {
  it.each([
    ['exit', CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z, -Math.PI / 2],
    ['sit', CABIN_SEAT_STAND.x, CABIN_SEAT_STAND.z, 0],
    ['television', -0.38, 1.24, -Math.PI / 2],
    ['cook', -0.38, -0.2, -Math.PI / 2],
    ['craft', 0.28, -0.55, Math.PI / 2],
    ['storage', 0.28, -2, Math.PI / 2],
    ['climbUp', LADDER_FOOT.x, LADDER_FOOT.z, 0],
  ])('%s, standing at it', (action, x, z, heading) => {
    expect(inside(x, z)).toBe(true);
    expect(cabinAction(standing(x, z, heading))).toBe(action);
  });

  it('is what is faced, from the middle of the aisle', () => {
    expect(cabinAction(standing(-0.05, -0.4, -Math.PI / 2))).toBe('cook');
    expect(cabinAction(standing(-0.05, -0.4, Math.PI / 2))).toBe('craft');
  });
});

describe('the RV\'s hatch', () => {
  it('is climbed through to the roof, left open, and climbed back down', () => {
    const occupant = standing(-0.2, -1.5);
    expect(beginClimb(occupant)).toBe(true);
    expect(occupant.hatchTarget).toBe(1);
    let climbed = false;
    for (let tick = 0; tick < 1200 && occupant.phase === 'climbing'; tick += 1) {
      stepCabinScript(occupant, DT);
      if (!onLadder(occupant)) continue;
      climbed = true;
      // Straight up the ladder, facing its rungs.
      expect(occupant.position.x).toBeCloseTo(LADDER_FOOT.x, 5);
      expect(Math.cos(occupant.heading)).toBeGreaterThan(0.9);
    }
    expect(climbed).toBe(true);
    expect(occupant).toMatchObject({ phase: 'walking', onRoof: true, hatchTarget: 1 });
    expect(occupant.position.y).toBeCloseTo(ROOF_Y, 5);
    // From up there the RV is whole, and the way back is all E does.
    expect(seenCutAway(occupant)).toBe(false);
    expect(cabinAction(occupant)).toBe('climbDown');
    expect(beginStepOut(occupant, -0.8)).toBe(false);

    for (let tick = 0; tick < 600; tick += 1) {
      walkCabin(occupant, 0, 0, 1.5 * DT, DT);
      expect(on(ROOF_WALKABLE, occupant.position.x, occupant.position.z)).toBe(true);
    }
    expect(occupant.position.y).toBe(ROOF_Y);
    expect(cabinAction(occupant)).toBeNull();

    occupant.position.set(HATCH_SIDE.x, ROOF_Y, HATCH_SIDE.z);
    expect(beginClimb(occupant)).toBe(true);
    settle(occupant);
    expect(occupant).toMatchObject({ phase: 'walking', onRoof: false, hatchTarget: 0 });
    expect(occupant.position.y).toBe(0);
    expect(seenCutAway(occupant)).toBe(true);
  });
});

describe('walking the RV cabin', () => {
  it('walks from the door to the bed without leaving the floor', () => {
    const occupant = standing(CABIN_DOOR_INSIDE.x, CABIN_DOOR_INSIDE.z, Math.PI / 2);
    for (let tick = 0; tick < 120; tick += 1) walkCabin(occupant, Math.PI / 2, Math.PI / 2, 1.5 * DT, DT);
    for (let tick = 0; tick < 400; tick += 1) {
      walkCabin(occupant, Math.PI, Math.PI, 1.5 * DT, DT);
      expect(inside(occupant.position.x, occupant.position.z)).toBe(true);
    }
    expect(occupant.position.z).toBeLessThan(-2.5);
    expect(occupant.position.y).toBe(0);
    // Pressed against the end of the floor, the stride stops.
    expect(occupant.speed).toBeLessThan(0.01);
  });

  it('steps in from the road: to the door as it opens, up over the sill, door shut behind', () => {
    const occupant = beginStepIn(new THREE.Vector3(-2.8, -0.82, 1.2), 0);
    expect(occupant.doorTarget).toBe(1);
    let highestBeforeSill = Number.NEGATIVE_INFINITY;
    for (let tick = 0; tick < 600 && occupant.phase === 'steppingIn'; tick += 1) {
      stepCabinScript(occupant, DT);
      if (occupant.position.x < CABIN_DOOR_OUTSIDE.x + 0.01) highestBeforeSill = Math.max(highestBeforeSill, occupant.position.y);
    }
    expect(occupant.phase).toBe('walking');
    expect(occupant.doorTarget).toBe(0);
    expect(occupant.position.x).toBeCloseTo(CABIN_DOOR_INSIDE.x, 5);
    expect(occupant.position.y).toBeCloseTo(0, 5);
    expect(highestBeforeSill).toBeCloseTo(-0.82, 5);
    expect(Math.sin(occupant.heading)).toBeGreaterThan(0.9);
  });

  it('steps out onto the ground beside the door, and only from walking', () => {
    const occupant = standing(-0.1, 0.4);
    expect(beginStepOut(occupant, -0.8)).toBe(true);
    expect(beginStepOut(occupant, -0.8)).toBe(false);
    settle(occupant);
    expect(occupant.phase).toBe('outside');
    expect(occupant.doorTarget).toBe(0);
    expect(occupant.position.x).toBeCloseTo(CABIN_DOOR_OUTSIDE.x, 5);
    expect(occupant.position.y).toBeCloseTo(-0.8, 5);
  });

  it('ends a scripted walk on the same pose whatever the tick length', () => {
    const fine = beginStepIn(new THREE.Vector3(-2.4, -0.82, 2.2), 1);
    const coarse = beginStepIn(new THREE.Vector3(-2.4, -0.82, 2.2), 1);
    for (let tick = 0; tick < 2000; tick += 1) stepCabinScript(fine, 1 / 240);
    for (let tick = 0; tick < 100; tick += 1) stepCabinScript(coarse, 1 / 12);
    expect(coarse.phase).toBe('walking');
    expect(coarse.position.distanceTo(fine.position)).toBeLessThan(1e-6);
  });
});

describe('the ladder up the tail', () => {
  const run = (occupant: CabinOccupant) => { for (let tick = 0; tick < 600; tick += 1) stepCabinScript(occupant, 1 / 60); };

  it('is climbed from the ground to the roof and back, never drawn cut away', () => {
    const occupant = beginRearClimb(new THREE.Vector3(1, -0.82, -5.5), 0);
    expect(seenCutAway(occupant)).toBe(false);
    run(occupant);
    expect(occupant.phase).toBe('walking');
    expect(occupant.onRoof).toBe(true);
    expect(cabinAction(occupant)).toBe('climbOff');
    expect(beginRearDescent(occupant, -0.82)).toBe(true);
    run(occupant);
    expect(occupant.phase).toBe('outside');
    expect(occupant.position.y).toBeCloseTo(-0.82);
    expect(occupant.position.z).toBeCloseTo(REAR_LADDER_FOOT.z);
  });
});
