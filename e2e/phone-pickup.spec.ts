import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { PHONE_PICKUP_LOCATION } from '../src/game/quests/phonePickup';
import { lngLatToLocal, localToLngLat } from '../src/world/geo';
import { gotoWorldReady } from './worldReady';

const SHOT = process.env.TERMINALVELOCITY_E2E_SHOT;
/** Mirrors gameplayConfig's CAR.alightSideOffset: a teleport sets the car on the point
 * and the pill this far to its side. */
const TELEPORT_SIDE_OFFSET = 2.4;

/**
 * The game opens without the phone: no PHONE button, and T does nothing. Arriving on it at
 * Sergels torg picks it up, and from then on the phone is there to open.
 */
test('the phone is found on Sergels torg, not owned from the start', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoWorldReady(page, '/?dev=1');
  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  const phoneButton = page.getByRole('button', { name: /^Phone/ });

  await page.keyboard.press('z');
  await expect(page.getByRole('button', { name: 'Open map' })).toBeVisible();
  await expect(phoneButton).toHaveCount(0);

  // Off the opening bus, and the bus gone: a teleport is refused while a ride owns the
  // player's position.
  await expect.poll(async () => (await snapshot()).mode, { timeout: 120_000 }).toBe('bus');
  await page.keyboard.press('b');
  await expect.poll(async () => (await snapshot()).mode, { timeout: 300_000 }).toBe('foot');
  // Gone once it starts to pull away: its 80m drive is minutes of wall clock under
  // software WebGL.
  await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.sendBusAway());
  await expect.poll(async () => (await snapshot()).phase, { timeout: 300_000 }).toBe('hidden');

  // Aimed so the pill, not the car, lands on the phone.
  const { heading } = (await snapshot()).person;
  const phone = lngLatToLocal(START_LOCATION, PHONE_PICKUP_LOCATION);
  const target = localToLngLat(START_LOCATION, {
    x: phone.x + Math.cos(heading) * TELEPORT_SIDE_OFFSET,
    z: phone.z - Math.sin(heading) * TELEPORT_SIDE_OFFSET,
  });
  await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), target);

  await expect(phoneButton).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText('A phone. Somebody dropped it here. It still has signal.')).toBeVisible();
  if (SHOT) await page.screenshot({ path: SHOT });
});
