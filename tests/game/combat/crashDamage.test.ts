import { describe, expect, it } from 'vitest';
import {
  CRASH, crashOccupantHurt, crashVehicleDamage, createCooldowns, impactShare, STRIKE, strikeDamage,
} from '@/game/combat/crashDamage';

describe('impactShare', () => {
  it('gives a body hitting a wall the whole of the closing speed', () => {
    expect(impactShare(1 / 1250, 0)).toBe(1);
  });

  it('splits it by mass between two bodies', () => {
    // Equal cars share it; a car hitting a bus takes most of it, the bus little.
    expect(impactShare(1 / 1250, 1 / 1250)).toBeCloseTo(0.5);
    expect(impactShare(1 / 1250, 1 / 12000)).toBeGreaterThan(0.9);
    expect(impactShare(1 / 12000, 1 / 1250)).toBeLessThan(0.1);
  });

  it('gives a car that runs into a walker a sliver', () => {
    expect(impactShare(1 / 1250, 1 / 80)).toBeLessThan(0.07);
  });

  it('gives what cannot move nothing', () => {
    expect(impactShare(0, 1 / 1250)).toBe(0);
  });
});

describe('crash damage', () => {
  it('leaves a parking bump alone', () => {
    expect(crashVehicleDamage(CRASH.safeSpeed)).toBe(0);
    expect(crashVehicleDamage(3)).toBe(0);
    expect(crashOccupantHurt(10)).toBe(0);
  });

  it('wrecks a sedan in two hard hits on a wall, and hurts its driver', () => {
    const hit = crashVehicleDamage(20);
    expect(hit).toBeGreaterThan(150 / 2 - 1);
    expect(hit).toBeLessThan(150);
    expect(crashOccupantHurt(25)).toBeGreaterThan(30);
    expect(crashOccupantHurt(25)).toBeLessThan(100);
  });
});

describe('strike damage', () => {
  it('lets a slow car nudge a walker', () => {
    expect(strikeDamage(STRIKE.safeSpeed)).toBe(0);
  });

  it('knocks a walker down at 20 m/s', () => {
    expect(strikeDamage(20)).toBeGreaterThanOrEqual(100);
    expect(strikeDamage(10)).toBeGreaterThan(0);
    expect(strikeDamage(10)).toBeLessThan(100);
  });
});

describe('cooldowns', () => {
  it('counts one contact once, then lets the next hit through', () => {
    const cooldowns = createCooldowns();
    expect(cooldowns.take('car', 10, 0.4)).toBe(true);
    expect(cooldowns.take('car', 10.2, 0.4)).toBe(false);
    expect(cooldowns.take('bus', 10.2, 0.4)).toBe(true);
    expect(cooldowns.take('car', 10.5, 0.4)).toBe(true);
  });

  it('starts over when the clock goes backwards', () => {
    const cooldowns = createCooldowns();
    cooldowns.take('car', 100, 1);
    expect(cooldowns.take('car', 2, 1)).toBe(true);
  });
});
