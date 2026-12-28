import { expect, test } from '@playwright/test';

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

  // N opens the vehicle menu; the saloon is parked ahead, its door in reach.
  await page.keyboard.press('n');
  await page.getByRole('dialog', { name: 'Spawn a vehicle' }).getByRole('button', { name: 'Spawn 90s saloon' }).click();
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

  // Walked on past it, the car goes behind the chase camera only in the last metre or so of
  // its reach. So: on out of reach, where ENTER goes, then backed into it again, where it
  // comes back held at the edge of the screen on the car's side, its arrow pointing there,
  // rather than hidden as it was: a press a floating button offers has no line at the foot
  // of the screen to fall back on (hintPrompt.ts).
  await page.keyboard.down('w');
  try {
    await expect(button).toBeHidden({ timeout: 120_000 });
  } finally {
    await page.keyboard.up('w');
  }
  await page.keyboard.down('s');
  let edge: string | null;
  let held: { x: number; y: number; width: number; height: number } | null;
  try {
    await expect(button).toBeVisible({ timeout: 120_000 });
    // Read before S comes up: backed on towards the car, the camera passes it again.
    edge = await button.getAttribute('data-edge');
    held = await button.boundingBox();
    if (SHOT) await page.screenshot({ path: SHOT.replace(/(\.png)?$/, '-edge.png') });
  } finally {
    await page.keyboard.up('s');
  }
  expect(edge).toMatch(/^(left|right|top|bottom)$/);
  expect(held).not.toBeNull();
  expect(held!.x).toBeGreaterThan(0);
  expect(held!.y).toBeGreaterThan(0);
  expect(held!.x + held!.width).toBeLessThan(viewport.width);
  expect(held!.y + held!.height).toBeLessThan(viewport.height);

  // Clicking boards by the driver's door, clip by clip, on a game clock that software WebGL
  // was measured running at a twentieth of the wall clock.
  await button.click();
  await expect.poll(async () => (await snapshot()).mode, { timeout: 240_000 }).toBe('vehicle');
  // In the car there is nothing to enter.
  await expect(button).toBeHidden();
});
