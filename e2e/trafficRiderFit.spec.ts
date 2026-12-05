import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { gotoWorldReady } from './worldReady';

/**
 * The walker fits inside an ambient parked car (trafficVehicles.ts). Those models carry no
 * seat marker, so the seat is synthesized from the bounding box; with the seat at the
 * middle of the box the seated diver's head stood 0.4 m through a hatchback's roof. Boards
 * the first parked car round the start and measures the posed, skinned rider against the
 * car's body in the car's own frame.
 *
 * Not @lean: boarding takes a few minutes of software-rendered wall clock.
 */
test('seats the walker inside a parked car, head under the roof', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__?.count() ?? 0), { timeout: 150_000 })
    .toBeGreaterThan(0);
  const id = await page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.list()[0].id);
  expect(await page.evaluate((car) => window.__TERMINALVELOCITY_TRAFFIC__!.board(car), id)).toBe(true);

  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.riderFit()?.phase ?? null), {
    timeout: 120_000,
  }).toBe('driving');
  // A moment for the seated pose to settle from the last frame of getting in.
  await page.waitForTimeout(1500);
  const fit = (await page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.riderFit()))!;
  expect(fit.headY, `${fit.model}: head ${fit.headY.toFixed(2)} m, roof ${fit.roofY.toFixed(2)} m`).toBeLessThan(fit.roofY);
  // Not sunk through the floor either: feet within a hand of the car's lowest point.
  expect(fit.feetY).toBeGreaterThan(fit.floorY - 0.15);
});
