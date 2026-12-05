import { expect, test } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

/**
 * Getting off is one continuous walk from the cabin to the kerb. The on-foot controller
 * used to take over from the rider's cabin spot rather than from where the walk ended, so
 * the pill jumped about three metres back towards the door on the frame it landed.
 */
test('getting off the bus walks to the kerb without jumping back', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoWorldReady(page, '/?dev=1');
  await expect.poll(async () => page.evaluate(() => {
    const bridge = window.__TERMINALVELOCITY_BUS_RIDER__;
    const state = bridge?.get();
    if (state?.mode === 'bus' && state.phase === 'driving') return true;
    if (state?.phase === 'hidden') bridge?.board();
    return false;
  }), { timeout: 120_000 }).toBe(true);

  // Every drawn frame's pose, so a one-frame jump cannot fall between two polls.
  await page.evaluate(() => {
    const trail: Array<{ x: number; z: number; mode: string }> = [];
    (window as unknown as { __alightTrail: typeof trail }).__alightTrail = trail;
    const record = () => {
      const state = window.__TERMINALVELOCITY_BUS_RIDER__?.get();
      if (state) trail.push({ x: state.person.x, z: state.person.z, mode: state.mode });
      requestAnimationFrame(record);
    };
    record();
  });
  await page.keyboard.press('b');
  await expect.poll(async () => (await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!)).mode, { timeout: 300_000 })
    .toBe('foot');
  // A few frames on foot, for the hand-over itself to be in the trail.
  await expect.poll(async () => page.evaluate(() => (window as unknown as { __alightTrail: Array<{ mode: string }> })
    .__alightTrail.filter((entry) => entry.mode === 'foot').length), { timeout: 60_000 }).toBeGreaterThan(3);

  const trail = await page.evaluate(() => (window as unknown as { __alightTrail: Array<{ x: number; z: number; mode: string }> }).__alightTrail);
  const firstFoot = trail.findIndex((entry) => entry.mode === 'foot');
  // From the frame before the hand-over on. Under software WebGL a frame is a few ticks,
  // so the walk itself moves up to about half a metre a frame; the old jump was three.
  for (let index = firstFoot; index < trail.length; index += 1) {
    const step = Math.hypot(trail[index].x - trail[index - 1].x, trail[index].z - trail[index - 1].z);
    expect(step, `frame ${index}`).toBeLessThan(1.2);
  }
});
