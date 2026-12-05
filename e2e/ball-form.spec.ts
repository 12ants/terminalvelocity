import { expect, test, type Page } from '@playwright/test';

import { PLAYER_FORMS } from '../src/game/gameplayConfig';
import { expectSetDownOutsideTheBus } from './busSetDown';
import { gotoWorldReady } from './worldReady';

/** The pill's walking pace (MOVEMENT.personWalkSpeed). Duplicated, as bus-interior-walk
 * does its bounds, so the spec checks the runtime against the number rather than with it. */
const WALK_SPEED = 3.1;

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
const meter = (page: Page) => page.getByRole('meter', { name: 'Stamina' });

// The ball is switched off in gameplayConfig; X does nothing, so this spec would only
// time out waiting for a ball that cannot come. It runs again when the form is back.
test.skip(!PLAYER_FORMS.ball, 'the ball form is switched off');

test('X curls the pill into a ball that rolls faster than it walks, with the meter up', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoWorldReady(page, '/?dev=1');

  // Off the opening bus the way a player gets off it: B, then the bus pulls in and lets
  // the rider down on foot. The debug board only starts a bus when none is out.
  await expect.poll(async () => page.evaluate(() => {
    const bridge = window.__TERMINALVELOCITY_BUS_RIDER__;
    const state = bridge?.get();
    if (state?.mode === 'bus' && state.phase === 'driving') return true;
    if (state?.phase === 'hidden') bridge?.board();
    return false;
  }), { timeout: 60_000 }).toBe(true);
  await page.keyboard.press('b');
  await expect.poll(async () => (await snapshot(page)).mode, { timeout: 180_000 }).toBe('foot');
  // Set down on the kerb outside the door, so the roll below starts in the street.
  await expectSetDownOutsideTheBus(page);

  const standing = await snapshot(page);
  expect(standing.ball.active).toBe(false);
  expect(standing.ball.stamina).toBe(standing.ball.staminaMax);
  // Full and uncurled, the meter has nothing to say, and the HUD is still in zen mode.
  await expect(meter(page)).toHaveCount(0);
  // Placed around the stop, from the map alone.
  expect(standing.ball.items).toBeGreaterThan(0);

  await page.keyboard.down('x');
  try {
    await expect.poll(async () => (await snapshot(page)).ball.active, { timeout: 60_000 }).toBe(true);
    await expect(meter(page)).toBeVisible();
    await expect(meter(page)).toHaveAttribute('aria-valuenow', String(Math.round(standing.ball.staminaMax)));

    const start = await snapshot(page);
    await page.keyboard.down('w');
    try {
      // Measured in the game's own time: under software WebGL frames come once or twice a
      // second and each runs at most eight ticks.
      await expect.poll(async () => (await snapshot(page)).simSeconds - start.simSeconds, { timeout: 120_000 })
        .toBeGreaterThan(1.5);
    } finally {
      await page.keyboard.up('w');
    }
    const rolled = await snapshot(page);
    const seconds = rolled.simSeconds - start.simSeconds;
    const distance = Math.hypot(rolled.person.x - start.person.x, rolled.person.z - start.person.z);
    console.log(`ball: ${distance.toFixed(2)} m in ${seconds.toFixed(2)} s, rolled ${(rolled.ball.rolled - start.ball.rolled).toFixed(2)} m`);
    expect(rolled.ball.active).toBe(true);
    // Faster than the pill walks, and spinning by what it covered.
    expect(distance / seconds).toBeGreaterThan(WALK_SPEED);
    expect(rolled.ball.rolled - start.ball.rolled).toBeGreaterThan(distance * 0.9);
  } finally {
    await page.keyboard.up('x');
  }

  await expect.poll(async () => (await snapshot(page)).ball.active, { timeout: 60_000 }).toBe(false);
  await expect(meter(page)).toHaveCount(0);
});
