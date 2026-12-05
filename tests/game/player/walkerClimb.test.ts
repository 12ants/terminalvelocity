import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld } from '@/physics/world';
import { createBody } from '@/physics/rigidBody';
import { box, collider, CATEGORY_BUILDINGS, CATEGORY_PROPS } from '@/physics/types';
import { resolveCharacterMovement, resolveCharacterSupport } from '@/physics/characterController';
import { BALL, CHARACTER } from '@/game/gameplayConfig';
import { createStamina, stepStamina, type StaminaState } from '@/game/player/stamina';
import {
  climbWalker, noteClimbFace, topsOut, TOP_OUT_REACH, walkerMayClimb, type ClimbFace, type WalkerVertical,
} from '@/game/player/walkerClimb';

const MASK = CATEGORY_BUILDINGS | CATEGORY_PROPS;
const DT = 1 / 60;
const WALK = 3.1;
/** The near face of every building below. */
const FACE_Z = 2;

/** Flat ground at 0 and one building, `height` tall, marked climbable as building edges are
 * (buildingColliders.ts), whose near face is at z = 2. */
function markedBuilding(height: number, climbable = true) {
  const world = createPhysicsWorld();
  world.addBody(createBody({
    id: 'block', type: 'static', position: new THREE.Vector3(0, height / 2, FACE_Z + 10),
    colliders: [collider(box(10, height / 2, 10))],
    userData: { category: CATEGORY_BUILDINGS, climbable },
  }));
  return world;
}

interface Climb {
  y: number;
  z: number;
  stamina: StaminaState;
  peak: number;
  /** Furthest the walker's centre got past the face while on it: how far into the building
   * the climb took it. */
  deepestOnFace: number;
  climbedSeconds: number;
  /** Where the walker's centre was on the first tick it stood at the top. */
  toppedAtZ: number | null;
}

/**
 * Walks north (+z) with forward + jump held for `seconds`, the way terminalVelocityRuntime's walker
 * blocks do a tick: the attempt gated on stamina, the move resolved against the world, the
 * climb or the ground, then stamina stepped on whether it climbed.
 */
function walkInto(world: ReturnType<typeof createPhysicsWorld>, seconds: number, stamina: StaminaState): Climb {
  const vertical: WalkerVertical = { verticalVelocity: 0, grounded: true };
  // No direction until a climb has pushed against a face.
  const face: ClimbFace = { x: 0, z: 0 };
  let x = 0;
  let y = 0;
  // Starting against the face, so what the walk up to it would regenerate does not count.
  let z = FACE_Z - CHARACTER.radius - 0.01;
  let climbing = false;
  let state = stamina;
  let peak = 0;
  let deepestOnFace = Number.NEGATIVE_INFINITY;
  let climbedSeconds = 0;
  let toppedAtZ: number | null = null;
  for (let tick = 0; tick < Math.round(seconds / DT); tick += 1) {
    const attempt = walkerMayClimb(true, state, climbing);
    const desiredX = x;
    const desiredZ = z + WALK * DT;
    const moved = resolveCharacterMovement(
      world, y, desiredX, desiredZ, CHARACTER.radius, CHARACTER.standColliderHeight, MASK, CHARACTER.mantleHeight, attempt,
    );
    x = moved.x;
    z = moved.z;
    if (moved.climbTop !== null) {
      noteClimbFace(face, desiredX, desiredZ, moved.x, moved.z);
    } else if (topsOut(climbing, moved.climbTop, moved.mantleTop)) {
      x += face.x * TOP_OUT_REACH;
      z += face.z * TOP_OUT_REACH;
    }
    let groundY = Math.max(0, resolveCharacterSupport(world, x, z, y, 0.3, MASK) ?? 0);
    if (moved.mantleTop !== null) groundY = Math.max(groundY, moved.mantleTop);
    if (moved.climbTop !== null) {
      y = climbWalker(vertical, y, moved.climbTop, groundY, DT);
    } else if (vertical.grounded) {
      y = groundY;
    }
    if (!vertical.grounded && moved.climbTop === null) {
      vertical.verticalVelocity -= CHARACTER.gravity * DT;
      y += vertical.verticalVelocity * DT;
      if (y <= groundY) {
        y = groundY;
        vertical.verticalVelocity = 0;
        vertical.grounded = true;
      }
    }
    climbing = moved.climbTop !== null;
    if (climbing) {
      climbedSeconds += DT;
      deepestOnFace = Math.max(deepestOnFace, z - FACE_Z);
    }
    state = stepStamina(state, climbing, DT);
    peak = Math.max(peak, y);
    if (toppedAtZ === null && moved.mantleTop !== null && y >= moved.mantleTop - 1e-6) toppedAtZ = z;
  }
  return { y, z, stamina: state, peak, deepestOnFace, climbedSeconds, toppedAtZ };
}

/** `current` points, inside the regeneration delay, as a climb that has just stopped leaves
 * them: what the test hands the climb is what it has to spend. */
function resting(current: number, max: number = BALL.stamina.base): StaminaState {
  return { current, max, sinceClimb: 0 };
}

describe('the walkers\' jump-climb', () => {
  it('is held at the face of a marked surface, not let into it', () => {
    const result = resolveCharacterMovement(
      markedBuilding(10), 0, 0, FACE_Z + 0.2, CHARACTER.radius, CHARACTER.standColliderHeight, MASK, CHARACTER.mantleHeight, true,
    );
    expect(result.climbTop).toBeCloseTo(10);
    expect(result.z).toBeLessThanOrEqual(FACE_Z - CHARACTER.radius + 1e-3);
  });

  it('goes up a marked building at its face and comes out on the roof by the edge', () => {
    const run = walkInto(markedBuilding(5), 6, createStamina());
    // Never further into the building than touching it, all the way up.
    expect(run.deepestOnFace).toBeLessThanOrEqual(-CHARACTER.radius + 1e-3);
    expect(run.y).toBeCloseTo(5, 3);
    // Set on the roof by the edge it climbed, then walked on, rather than surfacing metres
    // inside it.
    expect(run.toppedAtZ).not.toBeNull();
    expect(run.toppedAtZ!).toBeGreaterThan(FACE_Z);
    expect(run.toppedAtZ!).toBeLessThan(FACE_Z + 0.5);
    expect(run.z).toBeGreaterThan(FACE_Z + 5);
    expect(run.climbedSeconds).toBeCloseTo((5 - CHARACTER.mantleHeight) / CHARACTER.climbSpeed, 0);
  });

  it('drains the ball\'s stamina at the ball\'s rate while it climbs', () => {
    const run = walkInto(markedBuilding(5), 3, createStamina());
    // Three seconds: about 2.6 on the face, the rest walking the roof inside the regen delay.
    expect(run.stamina.current).toBeCloseTo(BALL.stamina.base - BALL.stamina.climbDrainPerSecond * run.climbedSeconds, 0);
    expect(run.stamina.current).toBeLessThan(BALL.stamina.base - 50);
  });

  it('will not start below the ball\'s start threshold: the face simply blocks', () => {
    const low = resting(BALL.stamina.climbStartThreshold - 1);
    expect(walkerMayClimb(true, low, false)).toBe(false);
    expect(walkerMayClimb(true, low, true)).toBe(true);
    expect(walkerMayClimb(false, createStamina(), false)).toBe(false);
    // Inside the regeneration delay, so nothing tops it up to the threshold meanwhile.
    const run = walkInto(markedBuilding(5), 0.9, low);
    expect(run.peak).toBe(0);
    expect(run.z).toBeLessThanOrEqual(FACE_Z - CHARACTER.radius + 1e-3);
  });

  it('drops when stamina runs out, and lands at the foot', () => {
    const run = walkInto(markedBuilding(20), 3, resting(40));
    // 40 points is 1.6 s on the face, 2.56 m at the climb speed.
    expect(run.peak).toBeCloseTo(40 / BALL.stamina.climbDrainPerSecond * CHARACTER.climbSpeed, 0);
    expect(run.y).toBe(0);
    expect(run.z).toBeLessThanOrEqual(FACE_Z - CHARACTER.radius + 1e-3);
  });

  it('still stops at the maximum climb height, however much stamina there is', () => {
    const run = walkInto(markedBuilding(20), 6, createStamina(BALL.stamina.cap));
    expect(run.peak).toBeCloseTo(CHARACTER.maxClimbHeight, 3);
  });

  it('still only climbs marked surfaces', () => {
    const run = walkInto(markedBuilding(5, false), 3, createStamina());
    expect(run.peak).toBe(0);
    expect(run.stamina.current).toBe(BALL.stamina.base);
  });
});
