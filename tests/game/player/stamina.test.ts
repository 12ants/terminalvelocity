import { describe, expect, it } from 'vitest';
import { BALL } from '@/game/gameplayConfig';
import {
  canClimb, collectStaminaItem, createStamina, pickupLine, staminaReading, staminaReadingChanged, stepStamina,
  type StaminaState,
} from '@/game/player/stamina';

const S = BALL.stamina;
const run = (state: StaminaState, climbing: boolean, seconds: number, dt = 1 / 60) => {
  let next = state;
  for (let t = 0; t < Math.round(seconds / dt); t += 1) next = stepStamina(next, climbing, dt);
  return next;
};

describe('stamina', () => {
  it('starts full at the base maximum', () => {
    expect(createStamina()).toMatchObject({ current: S.base, max: S.base });
  });

  it('drains while climbing, at the drain rate, and stops at zero', () => {
    const after = run(createStamina(), true, 1);
    expect(after.current).toBeCloseTo(S.base - S.climbDrainPerSecond, 6);
    expect(run(createStamina(), true, 10).current).toBe(0);
  });

  it('waits the delay after a climb before it regenerates, then refills at the regen rate', () => {
    const drained = run(createStamina(), true, 2);
    const during = run(drained, false, S.regenDelaySeconds * 0.9);
    expect(during.current).toBe(drained.current);
    const after = run(drained, false, S.regenDelaySeconds + 1);
    expect(after.current).toBeCloseTo(drained.current + S.regenPerSecond, 3);
    expect(run(drained, false, 30).current).toBe(S.base);
  });

  it('regenerates the same whatever the tick length', () => {
    const drained = run(createStamina(), true, 2);
    const fine = run(drained, false, 2.5, 1 / 240);
    const coarse = run(drained, false, 2.5, 1 / 8);
    expect(fine.current).toBeCloseTo(coarse.current, 6);
  });

  it('returns a full, idle state as itself, so the steady state allocates nothing', () => {
    const full = createStamina();
    expect(stepStamina(full, false, 1 / 60)).toBe(full);
  });

  it('needs the threshold to start a climb, but only something left to carry on', () => {
    const low: StaminaState = { current: S.climbStartThreshold - 1, max: S.base, sinceClimb: 0 };
    expect(canClimb(low, false)).toBe(false);
    expect(canClimb(low, true)).toBe(true);
    expect(canClimb({ ...low, current: S.climbStartThreshold }, false)).toBe(true);
    expect(canClimb({ ...low, current: 0 }, true)).toBe(false);
  });

  it('extends the maximum by the bonus with each item, refills to it, and stops at the cap', () => {
    let state = run(createStamina(), true, 3);
    state = collectStaminaItem(state);
    expect(state).toMatchObject({ current: S.base + S.itemBonus, max: S.base + S.itemBonus });
    for (let item = 0; item < 20; item += 1) state = collectStaminaItem(state);
    expect(state.max).toBe(S.cap);
    expect(state.current).toBe(S.cap);
  });

  it('reports a change to the HUD only on a new notch, a new maximum or a change of what the ball does', () => {
    const full = createStamina();
    const last = staminaReading(full, false, false);
    expect(staminaReadingChanged(null, full, false, false)).toBe(true);
    expect(staminaReadingChanged(last, full, false, false)).toBe(false);
    expect(staminaReadingChanged(last, { ...full, current: S.base - 1 }, false, false)).toBe(true);
    const notch = staminaReading({ ...full, current: 52 }, true, true);
    expect(staminaReadingChanged(notch, { ...full, current: 51 }, true, true)).toBe(false);
    expect(staminaReadingChanged(notch, { ...full, current: 49 }, true, true)).toBe(true);
    expect(staminaReadingChanged(last, full, true, false)).toBe(true);
    expect(staminaReadingChanged(last, collectStaminaItem(full), false, false)).toBe(true);
  });

  it('says what a pickup did', () => {
    expect(pickupLine({ max: 125, grew: true, key: 1 })).toBe('STAMINA UP · MAX 125');
    expect(pickupLine({ max: 250, grew: false, key: 2 })).toBe('STAMINA REFILLED');
  });
});
