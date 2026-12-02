import { describe, expect, it } from 'vitest';

import {
  BOOST_WORLD_BUILD_BUDGET_MS,
  createGroundSpeed,
  FAST_WORLD_BUILD_BUDGET_MS,
  WORLD_BUILD_BUDGET_MS,
  worldBuildBudgetMs,
} from '@/game/worldBuildBudget';

describe('worldBuildBudgetMs', () => {
  it('keeps the base budget on foot and through town', () => {
    for (const speed of [0, 1.5, 8, 15, Number.NaN, -3]) expect(worldBuildBudgetMs(speed)).toBe(WORLD_BUILD_BUDGET_MS);
  });

  it('rises with speed past town speeds, and stops at the most it may take', () => {
    const at30 = worldBuildBudgetMs(30);
    const at45 = worldBuildBudgetMs(45);
    expect(at30).toBeGreaterThan(WORLD_BUILD_BUDGET_MS);
    expect(at45).toBeGreaterThan(at30);
    expect(worldBuildBudgetMs(60)).toBe(FAST_WORLD_BUILD_BUDGET_MS);
    // On to the boost's top speed, and no further.
    expect(worldBuildBudgetMs(105)).toBeCloseTo((FAST_WORLD_BUILD_BUDGET_MS + BOOST_WORLD_BUILD_BUDGET_MS) / 2, 6);
    expect(worldBuildBudgetMs(150)).toBe(BOOST_WORLD_BUILD_BUDGET_MS);
    expect(worldBuildBudgetMs(400)).toBe(BOOST_WORLD_BUILD_BUDGET_MS);
    // Inside a 60fps frame even then.
    expect(BOOST_WORLD_BUILD_BUDGET_MS).toBeLessThan(1000 / 60);
  });
});

describe('createGroundSpeed', () => {
  it('settles on how fast the anchor moves, whatever the frame rate', () => {
    for (const fps of [20, 60, 144]) {
      const ground = createGroundSpeed();
      const dt = 1 / fps;
      for (let frame = 0; frame <= fps * 4; frame += 1) ground.sample(frame * dt * 40, 0, dt);
      expect(ground.speed()).toBeCloseTo(40, 1);
    }
  });

  it('starts from rest, and does not swing on one long frame', () => {
    const ground = createGroundSpeed();
    expect(ground.sample(100, 100, 1 / 60)).toBe(0);
    // One frame half a second long covering 10 m: 20 m/s for that frame, eased in.
    const after = ground.sample(110, 100, 0.5);
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(20);
  });

  it('reads a jump no vehicle makes as no speed at all', () => {
    const ground = createGroundSpeed();
    const dt = 1 / 60;
    for (let frame = 0; frame <= 120; frame += 1) ground.sample(frame * dt * 10, 0, dt);
    const before = ground.speed();
    ground.sample(5_000, 3_000, dt);
    expect(ground.speed()).toBe(before);
    // And drives on from where it landed.
    ground.sample(5_000 + 10 * dt, 3_000, dt);
    expect(ground.speed()).toBeCloseTo(before, 1);
  });

  it('ignores a frame with no time in it and a position that is not a number', () => {
    const ground = createGroundSpeed();
    ground.sample(0, 0, 1 / 60);
    expect(ground.sample(50, 0, 0)).toBe(0);
    expect(ground.sample(Number.NaN, 0, 1 / 60)).toBe(0);
  });

  it('re-seeds the anchor on reset so a teleport over a slow frame is not read as driving speed', () => {
    const ground = createGroundSpeed();
    for (let frame = 0; frame <= 60; frame += 1) ground.sample(frame * 0.5, 0, 1 / 60);
    expect(ground.speed()).toBeGreaterThan(20);

    // Teleport 150 m sideways: on a 0.8 s software-WebGL frame that would be 187.5 m/s
    // (under MAX_GROUND_SPEED) unless reset moves the last anchor with the teleport.
    ground.reset(150, 0);
    expect(ground.speed()).toBe(0);
    expect(ground.sample(150, 0, 0.8)).toBe(0);
  });
});
