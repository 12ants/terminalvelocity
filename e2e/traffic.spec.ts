import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { gotoWorldReady } from './worldReady';

/**
 * The ambient parked cars (trafficVehicles.ts): the plain models in assets/models/vehicles
 * are spawned sparsely along the roads round the player as real, drivable bodies. The unit
 * tests (tests/game/vehicles/trafficVehicles.test.ts) cover the metadata synthesis and the
 * physics; this is the check that the running app actually loads the GLBs and stands them
 * along the streets.
 *
 * Resumed on foot at the start, as tunnels.spec.ts is, so no opening ride holds the player
 * for minutes of software-rendered wall clock.
 */
test('spawns ambient parked cars along the roads round the start @lean', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const count = () => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__?.count() ?? 0);
  await expect.poll(count, { timeout: 120_000 }).toBeGreaterThan(0);

  // One evaluate, so the count and the list describe the same instant.
  const snapshot = await page.evaluate(() => ({
    count: window.__TERMINALVELOCITY_TRAFFIC__!.count(),
    cars: window.__TERMINALVELOCITY_TRAFFIC__!.list(),
  }));
  expect(snapshot.cars).toHaveLength(snapshot.count);
  for (const car of snapshot.cars) {
    expect(car.model.endsWith('.glb')).toBe(true);
    expect(Number.isFinite(car.x) && Number.isFinite(car.y) && Number.isFinite(car.z)).toBe(true);
    expect(Number.isFinite(car.heading)).toBe(true);
    expect(car.speed).toBeGreaterThanOrEqual(0);
  }
});