import { expect, test, type Page } from '@playwright/test';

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
const countOf = (page: Page) =>
  page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__?.count() ?? 0);

test('spawns ambient parked cars along the roads round the start @lean', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  await expect.poll(() => countOf(page), { timeout: 120_000 }).toBeGreaterThan(0);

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

/**
 * The parked cars are not scenery: one can be boarded, driven off and left again. The
 * bridge's `board` stands the player at the door and gets in, as E would; from there the
 * check is the game's own: the rider is posed to drive, W moves this car, and E leaves
 * it. (docs/suggestions/testing.md asked for exactly this, past the spawn check above;
 * trafficRiderFit.spec.ts covers the seat geometry separately.)
 */
test('an ambient parked car can be entered, driven and left @lean', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  await expect.poll(() => countOf(page), { timeout: 150_000 }).toBeGreaterThan(0);
  const car = (): Promise<{ id: string; x: number; z: number; speed: number } | null> =>
    page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.list()[0] ?? null);
  const first = await car();
  expect(await page.evaluate((id) => window.__TERMINALVELOCITY_TRAFFIC__!.board(id), first!.id)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.riderFit()?.phase ?? null), {
    timeout: 120_000,
  }).toBe('driving');

  // Hold W: the car we boarded is the one that pulls away from where it stood parked.
  const before = await car();
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => (await car())?.speed ?? 0, { timeout: 120_000 }).toBeGreaterThan(0.5);
    // Keep holding until it has actually travelled, not just twitched off the spot:
    // at software-WebGL speeds the first poll can win within half a metre.
    await expect.poll(async () => {
      const now = await car();
      return now ? Math.hypot(now.x - before!.x, now.z - before!.z) : 0;
    }, { timeout: 120_000 }).toBeGreaterThan(1);
    // Off the line and over the verge here, its wheels leave tracks (tireTracks.ts).
    await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.tracks()), { timeout: 60_000 }).toBeGreaterThan(0);
  } finally {
    await page.keyboard.up('w');
  }
  const after = await car();
  expect(after!.id).toBe(before!.id);

  // E gets out, as it does from any vehicle.
  await page.keyboard.press('e');
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__!.riderFit()), {
    timeout: 120_000,
  }).toBeNull();
});