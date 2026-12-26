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

  it('steps back up once frame time recovers for long enough, but not immediately', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 60; i += 1) budget.sample(dtFor(30));
    const loweredScale = budget.getScale();
    expect(loweredScale).toBeLessThan(1);

    // Not yet — the rolling average is still dominated by the recent slow frames, and
    // even once it clears the "fast" threshold, the streak hasn't reached STEP_UP_AFTER.
    for (let i = 0; i < 60; i += 1) budget.sample(dtFor(60));
    expect(budget.getScale()).toBe(loweredScale);

    for (let i = 0; i < 400; i += 1) budget.sample(dtFor(60));
    expect(budget.getScale()).toBeGreaterThan(loweredScale);
  });

  it('recovers to exactly full scale (1), the same ceiling as an unscaled quality tier', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 60; i += 1) budget.sample(dtFor(20));
    for (let i = 0; i < 2_000; i += 1) budget.sample(dtFor(120));
    expect(budget.getScale()).toBe(1);
  });

  it('finds its level in seconds, not frames, on a machine drawing a few frames a second', () => {
    const budget = createRenderBudget();
    let seconds = 0;
    while (budget.getScale() > 0.45 && seconds < 60) {
      budget.sample(dtFor(3));
      seconds += 1 / 3;
    }
    // Four steps; counted in frames, 45 a step, they took a minute.
    expect(budget.getScale()).toBeCloseTo(0.4, 5);
    expect(seconds).toBeLessThan(8);
  });

  it('does not step again on the frames from before its last step', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 45; i += 1) budget.sample(dtFor(30));
    expect(budget.getScale()).toBeCloseTo(0.85, 5);
    // Fast from here: the slow frames that stepped it are not held against the new scale.
    for (let i = 0; i < 100; i += 1) budget.sample(dtFor(50));
    expect(budget.getScale()).toBeCloseTo(0.85, 5);
  });

  it('is not stepped down by a burst of a few long frames amid fast ones', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 40; i += 1) budget.sample(dtFor(60));
    // Two seconds of them, past STEP_DOWN_AFTER_MS, but under MIN_TIMED_STREAK frames.
    for (let i = 0; i < 3; i += 1) budget.sample(0.7);
    for (let i = 0; i < 300; i += 1) budget.sample(dtFor(60));
    expect(budget.getScale()).toBe(1);
  });

  it('waits longer before each try at a level the machine cannot hold', () => {
    const budget = createRenderBudget();
    // Fast enough one step down, too slow at full: what a middling phone does.
    let steps = 0;
    for (let seconds = 0; seconds < 300;) {
      const dt = dtFor(budget.getScale() === 1 ? 40 : 60);
      if (budget.sample(dt)) steps += 1;
      seconds += dt;
    }
    // About a round trip every four seconds before, some 140 steps in five minutes.
    expect(steps).toBeGreaterThan(2);
    expect(steps).toBeLessThan(22);
  });

  it('as a floor remembers a level it cannot hold, though the one under it does', () => {
    const budget = createRenderBudget();
    let tries = 0;
    for (let seconds = 0; seconds < 300;) {
      const before = budget.getScale();
      const dt = dtFor(before === 1 ? 9 : 20);
      if (budget.sample(dt, 'floor') && before < 1 && budget.getScale() === 1) tries += 1;
      seconds += dt;
    }
    // Ten when the step before it, which holds, cleared the way.
    expect(tries).toBeGreaterThan(1);
    expect(tries).toBeLessThan(8);
  });

  it('forgets a failed try once a step up has held', () => {
    const budget = createRenderBudget();
    const run = (fps: number, seconds: number) => {
      for (let i = 0; i < seconds * fps; i += 1) budget.sample(dtFor(fps));
    };
    run(30, 1.6);
    run(60, 4);
    expect(budget.getScale()).toBe(1);
    run(30, 1.6); // undone at once: the next try waits twice as long
    run(60, 4);
    expect(budget.getScale()).toBeCloseTo(0.85, 5);
    run(60, 20); // up again, and held
    expect(budget.getScale()).toBe(1);
    run(30, 1.6);
    run(60, 4);
    expect(budget.getScale()).toBe(1);
  });

  it('goes back to full at once when automatic quality is switched off', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 500; i += 1) budget.sample(dtFor(15));
    expect(budget.getScale()).toBeLessThan(0.5);
    expect(budget.sample(dtFor(15), 'floor')).toBe(true);
    expect(budget.getScale()).toBe(1);
  });

  it('as a floor leaves a slow game alone until it nears ten frames a second', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 1_000; i += 1) budget.sample(dtFor(16), 'floor');
    expect(budget.getScale()).toBe(1);
    // Four stalls in a drive, not a slow game.
    for (let i = 0; i < 200; i += 1) budget.sample(i % 50 ? dtFor(25) : 0.4, 'floor');
    expect(budget.getScale()).toBe(1);
  });

  it('as a floor is at its lowest within three seconds of nine frames a second', () => {
    const budget = createRenderBudget();
    let time = 0;
    while (budget.getScale() > 0.35 && time < 10) { budget.sample(dtFor(9), 'floor'); time += dtFor(9); }
    expect(time).toBeLessThan(3);
  });

  it('as a floor goes back up at the twenty frames a second that a paced game holds', () => {
    const budget = createRenderBudget();
    for (let i = 0; i < 20; i += 1) budget.sample(dtFor(12), 'floor');
    expect(budget.getScale()).toBeLessThan(1);
    for (let i = 0; i < 1_500; i += 1) budget.sample(dtFor(20), 'floor');
    expect(budget.getScale()).toBe(1);
  });
});
