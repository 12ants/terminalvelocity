import { expect, test } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

// Bus interior bounds (src/game/vehicles/busModel.ts) — the rider's local x/z must stay inside
// these while aboard. Duplicated here rather than imported: the spec deliberately
// checks the bridge's numbers against the same constants the runtime clamps to, so a
// regression in either the export or this literal would show up as a real failure
// rather than the two drifting together silently.
const BUS_INTERIOR_HALF_WIDTH = 1.2;
const BUS_INTERIOR_HALF_LENGTH = 5.3;

test('the rider walks freely inside the moving bus', async ({ page }) => {
  test.setTimeout(420_000);

  await gotoWorldReady(page, '/?dev=1');

  // Up out of the opening's seat first. The rider gets up by themselves some seconds after
  // the camera has come in; GET UP, which comes up on them sooner, is only the quicker way,
  // and whichever happens first does (src/game/vehicles/openingSeat.ts). Nothing walks until
  // the slow stand-up is over. Before the driving check below, which has to be the last thing
  // before the walk, or the bus could pull up at a stop in between. A session whose opening
  // never boarded has no seat to get out of.
  const seatNow = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.seat ?? 'none');
  if ((await seatNow()) !== 'none') {
    // Its key rather than a click: the button rides on the swaying rider every frame, so
    // it is never still long enough for Playwright to call it stable.
    await expect.poll(async () => {
      if ((await seatNow()) === 'none') return 'none';
      if (await page.getByRole('button', { name: 'GET UP' }).isVisible()) await page.keyboard.press('e');
      return seatNow();
    }, { timeout: 360_000, intervals: [500] }).toBe('none');
  }

  // The opening ride can already be underway. The debug board action only starts a
  // hidden bus, so repeatedly calling it while aboard can never return true.
  await expect.poll(async () => page.evaluate(() => {
    const bridge = window.__TERMINALVELOCITY_BUS_RIDER__;
    const state = bridge?.get();
    if (state?.mode === 'bus' && state.phase === 'driving') return true;
    if (state?.phase === 'hidden') bridge?.board();
    return false;
  }), { timeout: 60_000 }).toBe(true);

  const before = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  expect(before.phase).toBe('driving');
  expect(before.mode).toBe('bus');

  // Walk forward inside the cabin. The bus itself is on autopilot (traveling === true
  // drives it, not player input) — this is purely the rider's own movement, the same W
  // key used on foot (terminalVelocityRuntime's keyboard handler + the `riding` branch of the fixed
  // step loop).
  await page.keyboard.down('w');
  try {
    // Wait for simulated movement, since two wall-clock seconds under software WebGL
    // can contain only a handful of physics ticks.
    await expect.poll(async () => page.evaluate((start) => {
      const state = window.__TERMINALVELOCITY_BUS_RIDER__!.get()!;
      return Math.hypot(state.riderLocal.x - start.riderLocal.x, state.riderLocal.z - start.riderLocal.z) > 0.3
        && Math.hypot(state.bus.x - start.bus.x, state.bus.z - start.bus.z) > 0.05;
    }, before), { timeout: 30_000 }).toBe(true);
  } finally {
    await page.keyboard.up('w');
  }

  const after = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  expect(after.phase === 'driving' || after.phase === 'braking').toBe(true);

  // The rider's position within the bus cabin (bus-local coordinates, what
  // clampToBusFloor bounds) must have actually changed — proving movement input drove
  // riderLocalOffsetRef rather than the pill sitting pinned at the boarding seat spot.
  const localDistance = Math.hypot(
    after.riderLocal.x - before.riderLocal.x,
    after.riderLocal.z - before.riderLocal.z,
  );
  expect(localDistance).toBeGreaterThan(0.3);

  // And it must stay within the cabin's floor, not merely "moved somewhere".
  expect(Math.abs(after.riderLocal.x)).toBeLessThanOrEqual(BUS_INTERIOR_HALF_WIDTH + 1e-6);
  expect(Math.abs(after.riderLocal.z)).toBeLessThanOrEqual(BUS_INTERIOR_HALF_LENGTH + 1e-6);

  // The bus itself must also have actually moved (it is on autopilot the whole time,
  // 'traveling' in terminalVelocityRuntime's fixed-step loop) — confirms this is a bus mid-route,
  // not a stationary prop, and that the rider's walk above happened on a moving vehicle
  // rather than a parked one. The threshold is deliberately small: the bus boards at a
  // dead stop and only has the short walking window to accelerate in, below cruise
  // speed, so this only needs to rule out "didn't move at all", not measure distance
  // covered.
  const busDistance = Math.hypot(after.bus.x - before.bus.x, after.bus.z - before.bus.z);
  expect(busDistance).toBeGreaterThan(0.05);
});
