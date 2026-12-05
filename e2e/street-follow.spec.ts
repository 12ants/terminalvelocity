import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { localToLngLat } from '../src/world/geo';
import { gotoWorldReady } from './worldReady';

/** How far the player is moved: past the street layer's 120 m rebuild step at the PS2
 * look's 400 m reach (threeWorld.ts's STREET_REBUILD_FRACTION). */
const MOVE_METERS = 150;

/**
 * The quick check: the world loads, the HUD answers, the developer's system log records
 * the build, and the street layer is built again round the player once they have moved on.
 *
 * Quick because it never rides the bus. A saved resume at the start puts the player on
 * foot there as soon as the world is up, the way a loaded game does, where NEW GAME's
 * opening ride owns the player for minutes of software-rendered wall clock. The move is
 * sideways to the way the player faces, which keeps the stream's look-ahead point inside
 * its restream distance: a new snapshot would build its own street layer and this would
 * not be the one being tested.
 */
test('logs the world build, and builds the street round the player once they have moved on @lean', async ({ page }) => {
  test.setTimeout(240_000);
  // Software WebGL is fill-bound and a sliced build advances once a frame: a small frame
  // is what makes the street rebuild below take seconds rather than over a minute.
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 22 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true, showDevLog: true, verboseSystemLog: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  await expect.poll(async () => (await snapshot()).mode, { timeout: 30_000 }).toBe('foot');

  await page.keyboard.press('z');
  await expect(page.getByRole('button', { name: 'World settings' })).toBeVisible();

  const log = page.getByRole('region', { name: 'Game log' });
  await expect(log).toBeVisible();
  await log.getByRole('button', { name: 'Builds' }).click();
  await expect(log.getByText(/full rebuild swapped in: \d+ ms over \d+ slices/).first()).toBeVisible();

  const { person } = await snapshot();
  const target = localToLngLat(START_LOCATION, {
    x: person.x + Math.cos(person.heading) * MOVE_METERS,
    z: person.z - Math.sin(person.heading) * MOVE_METERS,
  });
  await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), target);

  await expect(log.getByText(/street layer started: player \d+ m from where the last was asked for/).first())
    .toBeVisible({ timeout: 30_000 });
  await expect(log.getByText(/street layer swapped in round .*lamps/).first()).toBeVisible({ timeout: 120_000 });
});
