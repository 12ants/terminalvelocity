import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { BESIDE_OFFSET } from '../src/game/gameplayConfig';
import { localToLngLat } from '../src/world/geo';
import { gotoWorldReady, skipTitle } from './worldReady';

const SHOT = process.env.TERMINALVELOCITY_E2E_SHOT;

/**
 * On foot beside a car, an ENTER button floats over it, and clicking it gets in. The
 * runtime places the button itself every frame, so this checks it lands over the car on
 * screen rather than anywhere at all.
 */
test('an ENTER button floats over a car in reach, and clicking it gets in', async ({ page }) => {
  // The walk out of reach and back, and the way in, each minutes of wall clock under
  // software WebGL.
  test.setTimeout(720_000);
  // On foot at a saved place: the driver lets nobody off the opening bus until spoken to.
  await skipTitle(page);
  await gotoWorldReady(page, '/?dev=1', { start: false });
  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  await expect.poll(async () => (await snapshot()).mode, { timeout: 60_000 }).toBe('foot');

  const button = page.locator('button.vehicle-enter');
  await expect(button).toBeHidden();

  // N opens the vehicle menu, which parks the saloon a few metres ahead, out of reach.
  await page.keyboard.press('n');
  await page.getByRole('dialog', { name: 'Spawn a vehicle' }).getByRole('button', { name: 'Spawn 90s saloon' }).click();
  await expect.poll(async () => (await snapshot()).vehicles?.length, { timeout: 30_000 }).toBe(1);
  // Up to its driver's door. The map teleport sets the walker down to one side of the point
  // it is given, which this undoes, as the gta vehicle specs do.
  const parked = await snapshot();
  const [doorX, , doorZ] = parked.vehicles![0].entrances[0];
  const beside = localToLngLat(START_LOCATION, {
    x: doorX + Math.cos(parked.person.heading) * BESIDE_OFFSET,
    z: doorZ - Math.sin(parked.person.heading) * BESIDE_OFFSET,
  });
  await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), beside);
  await expect(button).toBeVisible({ timeout: 60_000 });
  // The word the runtime writes, beside the symbol and the E key cap.
  await expect(button.locator('[data-floating-label]')).toHaveText('ENTER 90S SALOON');
  await expect(button.locator('kbd')).toHaveText('E');
  const box = (await button.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThan(0);
  expect(box.y).toBeGreaterThan(0);
  expect(box.x + box.width).toBeLessThan(viewport.width);
  expect(box.y + box.height).toBeLessThan(viewport.height);
  if (SHOT) await page.screenshot({ path: SHOT });
  expect(await button.getAttribute('data-edge')).toBeNull();

  // Walked on past it, out of reach, ENTER goes; backed up to it again, it returns. The
  // saloon's reach is shorter than the chase camera's distance, so it stays in view: holding
  // a button at the screen's edge is floatingButtonPlacement's own test.
  await page.keyboard.down('w');
  try {
    await expect(button).toBeHidden({ timeout: 120_000 });
  } finally {
    await page.keyboard.up('w');
  }
  await page.keyboard.down('s');
  try {
    await expect(button).toBeVisible({ timeout: 120_000 });
  } finally {
    await page.keyboard.up('s');
  }

  // Clicking boards by the driver's door, clip by clip, on a game clock that software WebGL
  // was measured running at a twentieth of the wall clock.
  await button.click();
  await expect.poll(async () => (await snapshot()).mode, { timeout: 240_000 }).toBe('vehicle');
  // In the car there is nothing to enter.
  await expect(button).toBeHidden();
});
