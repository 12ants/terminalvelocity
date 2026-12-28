import { describe, expect, it } from 'vitest';
import { createRenderBudget } from '@/world/render/renderBudget';

/** One frame's dt in seconds for a steady frame rate. */
const dtFor = (fps: number) => 1 / fps;

describe('createRenderBudget', () => {
  it('starts at full scale and stays there while frames run comfortably fast', () => {
    const budget = createRenderBudget();
    let changed = false;
    for (let i = 0; i < 200; i += 1) changed = budget.sample(dtFor(60)) || changed;
    expect(changed).toBe(false);
    expect(budget.getScale()).toBe(1);
  });

  it('steps the scale down after a sustained run of slow frames', () => {
    const budget = createRenderBudget();
    let changed = false;
    for (let i = 0; i < 60; i += 1) changed = budget.sample(dtFor(30)) || changed;
    expect(changed).toBe(true);
    expect(budget.getScale()).toBeLessThan(1);
  });

  it('does not react to a single stalled frame amid otherwise-fast frames', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(60));
    const changed = budget.sample(0.5); // one huge stall
    expect(changed).toBe(false);
    expect(budget.getScale()).toBe(1);
  });

  it('never steps below the configured floor no matter how long frames stay slow', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 2_000; i += 1) budget.sample(dtFor(15));
    expect(budget.getScale()).toBeGreaterThanOrEqual(0.35);
    expect(budget.getScale()).toBeLessThan(1);
  });

  it('steps back up once frame time recovers for long enough, but not soon', () => {
    const budget = createRenderBudget();
    const run = (fps: number, seconds: number) => {
      for (let i = 0; i < seconds * fps; i += 1) budget.sample(dtFor(fps));
    };
    run(20, 3.2);
    const lowered = budget.getScale();
    expect(lowered).toBeLessThan(0.7);
    // Half a minute, because this level has been too slow once.
    run(60, 25);
    expect(budget.getScale()).toBe(lowered);
    run(60, 15);
    expect(budget.getScale()).toBeGreaterThan(lowered);
  });

  it('recovers to exactly full scale (1), the same ceiling as an unscaled quality tier', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 60; i += 1) budget.sample(dtFor(20));
    for (let i = 0; i < 40_000; i += 1) budget.sample(dtFor(120));
    expect(budget.getScale()).toBe(1);
  });

  it('finds its level in seconds, not frames, on a machine drawing a few frames a second', () => {
    const budget = createRenderBudget();
    let seconds = 0;
    while (budget.getScale() > 0.45 && seconds < 60) {
      budget.sample(dtFor(3));
      seconds += 1 / 3;
    }
    // Three steps; counted in frames, 45 a step, they took most of a minute.
    expect(budget.getScale()).toBeCloseTo(0.35, 5);
    expect(seconds).toBeLessThan(8);
  });

  it('does not step again on the frames from before its last step', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 45; i += 1) budget.sample(dtFor(30));
    expect(budget.getScale()).toBeCloseTo(0.7, 5);
    // Fast from here: the slow frames that stepped it are not held against the new scale.
    for (let i = 0; i < 100; i += 1) budget.sample(dtFor(50));
    expect(budget.getScale()).toBeCloseTo(0.7, 5);
  });

  it('is not stepped down by a burst of a few long frames amid fast ones', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(60));
    // Two seconds of them, past STEP_DOWN_AFTER_MS, but under MIN_TIMED_STREAK frames.
    for (let i = 0; i < 3; i += 1) budget.sample(0.7);
    for (let i = 0; i < 300; i += 1) budget.sample(dtFor(60));
    expect(budget.getScale()).toBe(1);
  });

  it('hardly ever moves on a machine too slow for the level above', () => {
    for (const [aim, slow, fast] of [['smooth', 40, 60], ['floor', 9, 30]] as const) {
      const budget = createRenderBudget();
      let steps = 0;
      for (let seconds = 0; seconds < 600;) {
        const dt = dtFor(budget.getScale() === 1 ? slow : fast);
        if (budget.sample(dt, aim)) steps += 1;
        seconds += dt;
      }
      // Tried after half a minute, one, two and four. Some 140 steps in five minutes, once.
      expect(steps).toBeGreaterThan(2);
      expect(steps).toBeLessThan(15);
    }
  });

  it('forgets a failed try once the level has held', () => {
    const budget = createRenderBudget();
    const run = (fps: number, seconds: number) => {
      for (let i = 0; i < seconds * fps; i += 1) budget.sample(dtFor(fps));
    };
    run(30, 1.6);
    run(60, 32);
    expect(budget.getScale()).toBe(1);
    run(30, 1.6); // too slow again: the next try waits twice as long
    run(60, 32);
    expect(budget.getScale()).toBeCloseTo(0.7, 5);
    run(60, 32 + 65); // up again, and held
    expect(budget.getScale()).toBe(1);
    run(30, 1.6);
    run(60, 32);
    expect(budget.getScale()).toBe(1);
  });

  it('comes back up through a drive with a long frame in it now and then', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(9), 'floor');
    expect(budget.getScale()).toBe(0.35);
    // The woods of 2026-12-27's speed test, in milliseconds: 36 frames a second, a quarter of them
    // over 33, one in 20 over 50, five in 45 s over 100. It was still at 35% at the end of it.
    const drive = (seconds: number) => {
      for (let time = 0, i = 0; time < seconds; i += 1) {
        const ms = i % 330 === 0 ? 135 : i % 20 === 0 ? 55 : i % 4 === 0 ? 38 : 22;
        budget.sample(ms / 1000, 'floor');
        time += ms / 1000;
      }
    };
    drive(45);
    expect(budget.getScale()).toBeGreaterThan(0.35);
    drive(120);
    expect(budget.getScale()).toBe(1);
  });

  it('stays down while a third of the time is slow', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(9), 'floor');
    // Eight seconds with headroom, four without, though not slow enough to go lower.
    for (let round = 0; round < 30; round += 1) {
      for (let i = 0; i < 8 * 30; i += 1) budget.sample(dtFor(30), 'floor');
      for (let i = 0; i < 4 * 24; i += 1) budget.sample(dtFor(24), 'floor');
    }
    expect(budget.getScale()).toBe(0.35);
  });

  it('never lowers anything with automatic quality off, and puts back what was lowered', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(9), 'floor');
    expect(budget.sample(dtFor(9), 'none')).toBe(true);
    for (let i = 0; i < 500; i += 1) expect(budget.sample(dtFor(3), 'none')).toBe(false);
    expect(budget.getScale()).toBe(1);
  });

  it('goes back to full at once when another automatic quality is chosen', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 500; i += 1) budget.sample(dtFor(15));
    expect(budget.getScale()).toBeLessThan(0.5);
    expect(budget.sample(dtFor(15), 'floor')).toBe(true);
    expect(budget.getScale()).toBe(1);
  });

  it('as a floor leaves the settings alone until the game is under some twenty frames a second', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 1_000; i += 1) budget.sample(dtFor(24), 'floor');
    expect(budget.getScale()).toBe(1);
    // Four stalls in a drive, not a slow game.
    for (let i = 0; i < 200; i += 1) budget.sample(i % 50 ? dtFor(28) : 0.4, 'floor');
    expect(budget.getScale()).toBe(1);
  });

  it('as a floor is at its lowest within three seconds of nine frames a second', () => {
    const budget = createRenderBudget();
    let time = 0;
    while (budget.getScale() > 0.35 && time < 10) { budget.sample(dtFor(9), 'floor'); time += dtFor(9); }
    expect(time).toBeLessThan(3);
  });

  it('as a floor lowers a game the pacer holds at 20 a second, and raises one it holds at 30', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 100; i += 1) budget.sample(dtFor(20), 'floor');
    expect(budget.getScale()).toBeLessThan(1);
    for (let i = 0; i < 6_000; i += 1) budget.sample(dtFor(30), 'floor');
    expect(budget.getScale()).toBe(1);
  });
});
