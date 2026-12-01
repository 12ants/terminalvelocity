import { describe, expect, it } from 'vitest';
import { BOXMAN_CLIP_SECONDS, BOXMAN_SCRIPTED_RATE } from '@/game/player/boxmanAnimation';
import {
  BAIL_OUT_SPEED, easeVehicleMove, enterSequence, exitSequence, rollPace, sampleVehicleMove,
} from '@/game/player/vehicleMoves';

describe('vehicle moves', () => {
  it('gets in by opening the driver\'s door and sitting down, with the right-hand clips', () => {
    const steps = enterSequence(false);
    expect(steps.map((step) => step.clip)).toEqual(['open_door_standing_right', 'sit_down_right']);
    expect(steps.map((step) => step.motion)).toEqual(['at-door', 'into-seat']);
    // The door can be walked away from; sitting down finishes.
    expect(steps.map((step) => step.cancellable)).toEqual([true, false]);
    expect(steps[1].seconds).toBeCloseTo(BOXMAN_CLIP_SECONDS.sit_down_right / BOXMAN_SCRIPTED_RATE, 9);
  });

  it('climbs into an airplane in one move', () => {
    expect(enterSequence(true).map((step) => step.clip)).toEqual(['enter_airplane_right']);
  });

  it('gets out of a parked vehicle standing up and shutting the door', () => {
    for (const speed of [0, 2, -2]) {
      expect(exitSequence(speed).map((step) => step.clip)).toEqual(['stand_up_left', 'close_door_standing_right']);
    }
  });

  it('rolls out of one still moving, forwards or backing up', () => {
    for (const speed of [BAIL_OUT_SPEED + 0.5, -(BAIL_OUT_SPEED + 0.5), 25]) {
      const steps = exitSequence(speed);
      expect(steps.map((step) => step.clip)).toEqual(['drop_running_roll']);
      expect(steps[0].motion).toBe('roll');
    }
  });

  it('says which step is playing and how far through it', () => {
    const steps = enterSequence(false);
    expect(sampleVehicleMove(steps, 0)).toMatchObject({ index: 0, progress: 0 });
    const halfFirst = sampleVehicleMove(steps, steps[0].seconds / 2);
    expect(halfFirst.index).toBe(0);
    expect(halfFirst.progress).toBeCloseTo(0.5, 9);
    expect(sampleVehicleMove(steps, steps[0].seconds + 0.01).index).toBe(1);
    expect(sampleVehicleMove(steps, steps[0].seconds + steps[1].seconds + 0.01)).toEqual({ step: null, index: 2, progress: 1 });
  });

  it('eases each move in and out', () => {
    expect(easeVehicleMove(0)).toBe(0);
    expect(easeVehicleMove(0.5)).toBeCloseTo(0.5, 9);
    expect(easeVehicleMove(1)).toBeCloseTo(1, 9);
    expect(easeVehicleMove(2)).toBeCloseTo(1, 9);
  });

  it('rolls on at the vehicle\'s speed, capped, and bleeds it away', () => {
    expect(rollPace(5, 0)).toBe(5);
    expect(rollPace(-5, 0)).toBe(5);
    expect(rollPace(30, 0)).toBe(8);
    const roll = exitSequence(10)[0];
    expect(rollPace(5, roll.seconds)).toBeLessThan(5 * 0.4);
  });
});
