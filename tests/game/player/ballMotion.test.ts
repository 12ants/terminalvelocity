import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld } from '@/physics/world';
import { createBody } from '@/physics/rigidBody';
import { box, collider, CATEGORY_BUILDINGS, CATEGORY_PROPS } from '@/physics/types';
import {
  resolveCharacterCeiling, resolveCharacterMovement, resolveCharacterSupport,
} from '@/physics/characterController';
import { BALL, CHARACTER, PLAYER_FORMS } from '@/game/gameplayConfig';
import {
  ballChangeTime, ballMorphScale, ballPace, ballRollAngle, rollAdvance, stepBallMotion, wantsBall,
  type BallBody, type BallWorld,
} from '@/game/player/ballMotion';
import { createStamina, stepStamina, type StaminaState } from '@/game/player/stamina';

const MASK = CATEGORY_BUILDINGS | CATEGORY_PROPS;
const DT = 1 / 60;

/** Flat ground at 0 and one building, `height` tall, whose near face is at z = 2. */
function buildingWorld(height: number): BallWorld {
  const physics = createPhysicsWorld();
  physics.addBody(createBody({
    id: 'block', type: 'static', position: new THREE.Vector3(0, height / 2, 12),
    colliders: [collider(box(10, height / 2, 10))],
    userData: { category: CATEGORY_BUILDINGS },
  }));
  return {
    move: (feetY, x, z, attemptClimb) => resolveCharacterMovement(
      physics, feetY, x, z, BALL.radius, BALL.radius, MASK, CHARACTER.mantleHeight, attemptClimb, 'any'),
    surfaceAt: (x, z, feetY) => Math.max(0, resolveCharacterSupport(physics, x, z, feetY, 0.3, MASK) ?? 0),
    ceiling: (x, z, previousY, desiredY) => resolveCharacterCeiling(physics, x, z, previousY, desiredY, 2 * BALL.radius, BALL.radius / 2),
  };
}

interface Run {
  body: BallBody;
  stamina: StaminaState;
  peak: number;
  climbedSeconds: number;
  rolled: number;
}

/** Rolls the ball north (+z) for `seconds`, pushing forward while `pushing(t)` says so. */
function roll(world: BallWorld, seconds: number, stamina: StaminaState, pushing: (t: number) => boolean = () => true): Run {
  let body: BallBody = { x: 0, y: 0, z: 0, verticalVelocity: 0, grounded: true, climbing: false };
  let state = stamina;
  let peak = 0;
  let climbedSeconds = 0;
  let rolled = 0;
  for (let tick = 0; tick < Math.round(seconds / DT); tick += 1) {
    const push = pushing(tick * DT);
    const pace = push ? ballPace(false, 1) : 0;
    const step = stepBallMotion(body, body.x, body.z + pace * DT, push, state, world, DT);
    rolled += rollAdvance(step.x - body.x, step.z - body.z, 0, step.risen);
    state = stepStamina(state, step.climbing, DT);
    if (step.climbing) climbedSeconds += DT;
    body = step;
    peak = Math.max(peak, body.y);
  }
  return { body, stamina: state, peak, climbedSeconds, rolled };
}

describe('the ball', () => {
  it('never curls up while the ball is switched off', () => {
    expect(PLAYER_FORMS.ball).toBe(false);
    expect(wantsBall(true, true, false, false)).toBe(false);
  });

  it.skipIf(!PLAYER_FORMS.ball)('curls up only on foot, off the bus and out of the water', () => {
    expect(wantsBall(true, true, false, false)).toBe(true);
    expect(wantsBall(false, true, false, false)).toBe(false);
    expect(wantsBall(true, false, false, false)).toBe(false);
    expect(wantsBall(true, true, true, false)).toBe(false);
    expect(wantsBall(true, true, false, true)).toBe(false);
  });

  it('rolls faster than either body runs', () => {
    expect(ballPace(false, 1)).toBeGreaterThan(Math.max(6.4, 5.6));
    expect(ballPace(true, 1)).toBeGreaterThan(ballPace(false, 1));
    expect(ballPace(false, -1)).toBeLessThan(ballPace(false, 1));
  });

  it('spins up a wall it is pushed into, at the climb speed, and rolls on onto the roof', () => {
    const run = roll(buildingWorld(8), 3.5, createStamina());
    expect(run.body.y).toBeCloseTo(8, 3);
    expect(run.body.grounded).toBe(true);
    // Up on the roof and well in from the edge it climbed, not inside the building.
    expect(run.body.z).toBeGreaterThan(4);
    // The climb itself ran at the climb speed, until the last ledge was hopped.
    expect(run.climbedSeconds).toBeGreaterThan((8 - CHARACTER.mantleHeight - 0.1) / BALL.climbSpeed - 0.05);
    expect(run.climbedSeconds).toBeLessThan((8 - CHARACTER.mantleHeight) / BALL.climbSpeed + 0.05);
    expect(run.stamina.current).toBeLessThan(BALL.stamina.base);
  });

  it('rolls off the far edge of the roof and falls under gravity, not down a slope', () => {
    const run = roll(buildingWorld(8), 7, createStamina());
    expect(run.body.z).toBeGreaterThan(22);
    expect(run.body.y).toBe(0);
    let body: BallBody = { x: 0, y: 8, z: 21.5, verticalVelocity: 0, grounded: true, climbing: false };
    const world = buildingWorld(8);
    for (let tick = 0; tick < 12; tick += 1) body = stepBallMotion(body, body.x, body.z + 0.12, true, createStamina(), world, DT);
    // Ten ticks past the edge under gravity: about half a metre down, not eaten up by a snap.
    expect(body.grounded).toBe(false);
    expect(body.y).toBeGreaterThan(7);
    expect(body.y).toBeLessThan(8);
  });

  it('is held at the face while it climbs, rather than passing into the wall', () => {
    let body: BallBody = { x: 0, y: 0, z: 1.5, verticalVelocity: 0, grounded: true, climbing: false };
    const world = buildingWorld(8);
    for (let tick = 0; tick < 60; tick += 1) {
      body = stepBallMotion(body, body.x, body.z + 0.2, true, createStamina(), world, DT);
    }
    expect(body.climbing).toBe(true);
    expect(body.z).toBeLessThanOrEqual(2 - BALL.radius + 1e-3);
  });

  it('is simply blocked by the wall without the stamina to start', () => {
    const tired: StaminaState = { current: BALL.stamina.climbStartThreshold - 1, max: BALL.stamina.base, sinceClimb: 0 };
    const run = roll(buildingWorld(8), 0.5, tired);
    expect(run.peak).toBe(0);
    expect(run.body.z).toBeLessThanOrEqual(2 - BALL.radius + 1e-3);
  });

  it('drops and falls back to the ground when forward is let go mid-climb', () => {
    const run = roll(buildingWorld(20), 4, createStamina(), (t) => t < 1.5);
    expect(run.peak).toBeGreaterThan(3);
    expect(run.body.y).toBe(0);
    expect(run.body.grounded).toBe(true);
  });

  it('drops when stamina runs out on a wall taller than it can climb, and stays down until it has rested', () => {
    const run = roll(buildingWorld(40), 6, createStamina());
    const reach = (BALL.stamina.base / BALL.stamina.climbDrainPerSecond) * BALL.climbSpeed;
    expect(run.peak).toBeGreaterThan(reach - 0.5);
    expect(run.peak).toBeLessThan(reach + 0.5);
    expect(run.body.y).toBe(0);
  });

  it('spins by the distance it rolled over its radius, forwards and up walls alike', () => {
    expect(ballRollAngle(BALL.radius * Math.PI)).toBeCloseTo(Math.PI);
    expect(rollAdvance(0, 2, 0, 0)).toBeCloseTo(2);
    expect(rollAdvance(0, -2, 0, 0)).toBeCloseTo(-2);
    expect(rollAdvance(2, 0, Math.PI / 2, 0)).toBeCloseTo(2);
    expect(rollAdvance(2, 0, 0, 0)).toBeCloseTo(0);
    expect(rollAdvance(0, 0, 0, 1.5)).toBeCloseTo(1.5);
    // The roll up the wall is counted: more than the ground it covered.
    const run = roll(buildingWorld(8), 3.5, createStamina());
    expect(run.rolled).toBeGreaterThan(run.body.z + 6);
  });

  it('morphs as a pure function of the time since the change, and reverses from where it got to', () => {
    expect(ballMorphScale(true, 0)).toBe(0);
    expect(ballMorphScale(true, BALL.morphSeconds)).toBe(1);
    expect(ballMorphScale(false, BALL.morphSeconds * 2)).toBe(0);
    expect(ballMorphScale(true, -1)).toBe(0);
    const curledAt = 10;
    const now = curledAt + BALL.morphSeconds * 0.3;
    const midway = ballMorphScale(true, now - curledAt);
    const uncurledAt = ballChangeTime(now, curledAt);
    expect(ballMorphScale(false, now - uncurledAt)).toBeCloseTo(midway, 10);
    // A change long after the last one starts from the beginning.
    expect(ballChangeTime(50, Number.NEGATIVE_INFINITY)).toBe(50);
  });
});
