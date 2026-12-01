import { describe, expect, it } from 'vitest';

import {
  createOpeningSeat, leaveOpeningSeat, OPENING_AUTO_GET_UP_SECONDS, OPENING_GET_UP_PROMPT_SECONDS, OPENING_SEAT_POSE, OPENING_STAND_SPOT,
  OPENING_STAND_UP_RATE, OPENING_STAND_UP_SECONDS, openingGetUpOffered, openingSeatPose, requestOpeningGetUp,
  stepOpeningSeat, takeOpeningSeat,
} from '@/game/vehicles/openingSeat';
import { CAMERA_BLEND_SECONDS } from '@/game/camera/cameraBlend';
import { BOXMAN_SCRIPTED_RATE } from '@/game/player/boxmanAnimation';
import { isNearBusDoor } from '@/game/vehicles/busExit';
import {
  BUS_AISLE_HALF_WIDTH, BUS_FLOOR_Y, BUS_SEAT_CUSHION_TOP_Y, BUS_SEAT_X, clampToBusFloor, resolveAgainstBusInterior,
} from '@/game/vehicles/busModel';
import { CHARACTER } from '@/game/gameplayConfig';

const TICK = 1 / 60;

function run(seat: ReturnType<typeof createOpeningSeat>, holding: boolean, seconds: number) {
  for (let t = 0; t < seconds; t += TICK) stepOpeningSeat(seat, holding, TICK);
}

describe('openingSeat', () => {
  it('has no say over a rider who was never seated', () => {
    const seat = createOpeningSeat();
    run(seat, false, 1);
    const pose = openingSeatPose(seat);
    expect(pose.clip).toBeNull();
    expect(pose.holdsInput).toBe(false);
    expect([pose.offsetX, pose.offsetZ, pose.lift]).toEqual([0, 0, 0]);
  });

  it('keeps the rider sat in the seat, controls held, for as long as the film holds', () => {
    const seat = createOpeningSeat();
    takeOpeningSeat(seat);
    run(seat, true, 60);
    const pose = openingSeatPose(seat);
    expect(pose.clip).toBe('sitting');
    expect(pose.holdsInput).toBe(true);
    expect(OPENING_STAND_SPOT.x + pose.offsetX).toBeCloseTo(OPENING_SEAT_POSE.x, 9);
    expect(OPENING_STAND_SPOT.z + pose.offsetZ).toBeCloseTo(OPENING_SEAT_POSE.z, 9);
    // On the cushion, a little into it, not standing on the floor.
    expect(BUS_FLOOR_Y + pose.lift).toBeLessThan(BUS_SEAT_CUSHION_TOP_Y);
    expect(BUS_FLOOR_Y + pose.lift).toBeGreaterThan(BUS_SEAT_CUSHION_TOP_Y - 0.1);
  });

  it('stays sat after WAKE UP, offering GET UP only after a few seconds', () => {
    const seat = createOpeningSeat();
    takeOpeningSeat(seat);
    run(seat, true, 5);
    expect(openingGetUpOffered(seat)).toBe(false);
    stepOpeningSeat(seat, false, TICK);
    run(seat, false, OPENING_GET_UP_PROMPT_SECONDS - 0.2);
    expect(openingSeatPose(seat).clip).toBe('sitting');
    expect(openingGetUpOffered(seat)).toBe(false);
    // A key pressed before the button shows does nothing.
    expect(requestOpeningGetUp(seat)).toBe(false);
    expect(openingSeatPose(seat).clip).toBe('sitting');

    run(seat, false, 0.4);
    expect(openingGetUpOffered(seat)).toBe(true);
    // And without a press the rider stays sat until the camera has been in for a while.
    run(seat, false, OPENING_AUTO_GET_UP_SECONDS - OPENING_GET_UP_PROMPT_SECONDS - 0.6);
    expect(openingSeatPose(seat).clip).toBe('sitting');
    expect(openingSeatPose(seat).holdsInput).toBe(true);
    expect(openingGetUpOffered(seat)).toBe(true);
  });

  it('gets up by itself three seconds before the camera has finished coming in', () => {
    expect(OPENING_AUTO_GET_UP_SECONDS).toBe(CAMERA_BLEND_SECONDS - 3);
    const seat = createOpeningSeat();
    takeOpeningSeat(seat);
    stepOpeningSeat(seat, false, TICK);
    run(seat, false, CAMERA_BLEND_SECONDS - 3.5);
    expect(openingSeatPose(seat).clip).toBe('sitting');
    run(seat, false, 1);
    expect(openingSeatPose(seat).clip).toBe('stand_up_left');
    // Up out of the seat and then free, as after GET UP.
    run(seat, false, OPENING_STAND_UP_SECONDS + 0.5);
    expect(openingSeatPose(seat).holdsInput).toBe(false);
  });

  it('stands up very slowly into the aisle once GET UP is pressed', () => {
    const seat = createOpeningSeat();
    takeOpeningSeat(seat);
    stepOpeningSeat(seat, false, TICK);
    run(seat, false, OPENING_GET_UP_PROMPT_SECONDS + 0.1);
    expect(requestOpeningGetUp(seat)).toBe(true);
    expect(openingGetUpOffered(seat)).toBe(false);
    stepOpeningSeat(seat, false, TICK);

    const rising = openingSeatPose(seat);
    expect(rising.clip).toBe('stand_up_left');
    expect(rising.rate).toBe(OPENING_STAND_UP_RATE);
    // Far slower than the getting-out-of-a-car pace, and so well over four seconds.
    expect(rising.rate).toBeLessThan(BOXMAN_SCRIPTED_RATE / 8);
    expect(OPENING_STAND_UP_SECONDS).toBeGreaterThan(4);
    expect(rising.holdsInput).toBe(true);

    let lastLift = rising.lift;
    let lastX = rising.offsetX;
    for (let t = 0; t < OPENING_STAND_UP_SECONDS - 0.3; t += TICK) {
      stepOpeningSeat(seat, false, TICK);
      const pose = openingSeatPose(seat);
      // Off the cushion and over toward the aisle, never back.
      expect(pose.lift).toBeLessThanOrEqual(lastLift + 1e-12);
      expect(Math.abs(pose.offsetX)).toBeLessThanOrEqual(Math.abs(lastX) + 1e-12);
      lastLift = pose.lift;
      lastX = pose.offsetX;
    }
    run(seat, false, 0.5);
    const up = openingSeatPose(seat);
    expect(up.clip).toBeNull();
    expect(up.holdsInput).toBe(false);
    expect([up.offsetX, up.offsetZ, up.lift]).toEqual([0, 0, 0]);
  });

  it('can be left outright, for the walk off the bus', () => {
    const seat = createOpeningSeat();
    takeOpeningSeat(seat);
    leaveOpeningSeat(seat);
    expect(openingSeatPose(seat).clip).toBeNull();
  });

  it('seats the rider in a real seat, and stands them in the aisle clear of it and the door', () => {
    expect(Math.abs(OPENING_SEAT_POSE.x)).toBe(BUS_SEAT_X);
    expect(Math.abs(OPENING_STAND_SPOT.x)).toBeLessThanOrEqual(BUS_AISLE_HALF_WIDTH);
    // Where the rider stands is a place the cabin's own clamps leave alone: the first step
    // of the walk is not a shove out of a seat row.
    const clamped = clampToBusFloor(OPENING_STAND_SPOT.x, OPENING_STAND_SPOT.z);
    const resolved = resolveAgainstBusInterior(clamped.x, clamped.z, CHARACTER.radius);
    expect(resolved.x).toBeCloseTo(OPENING_STAND_SPOT.x, 6);
    expect(resolved.z).toBeCloseTo(OPENING_STAND_SPOT.z, 6);
    // The opening's only button is WAKE UP; GET OFF waits for a walk to the door.
    expect(isNearBusDoor(OPENING_STAND_SPOT)).toBe(false);
  });
});
