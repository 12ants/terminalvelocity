import { expect, test } from '@playwright/test';

import { START_LOCATION, TELEPORT_LOCATIONS } from '../src/game/config';
import { gotoWorldReady } from './worldReady';

/**
 * A teleport out of the world on screen loads the world round the destination at once and
 * builds it ground-first: the player is set on the new ground's height as its data comes
 * in, its ground goes in next, then its roads, and the landuse, water, street and
 * buildings fill in over them.
 * Before, the restream picked the place up a second later, centred 420 m ahead, and
 * swapped it in whole once everything was built, so the ground came last.
 *
 * The destination is the map's Ryssbergen South, 1.6 km from the start: past the 700 m a
 * snapshot is trusted to cover, and in the shipped tiles.
 */
test('a teleport out of the world on screen puts its ground in first', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 22 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true, showDevLog: true, verboseSystemLog: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  await expect.poll(async () => (await snapshot()).mode, { timeout: 30_000 }).toBe('foot');

  await page.keyboard.press('z');
  const log = page.getByRole('region', { name: 'Game log' });
  await expect(log).toBeVisible();
  await expect(log.getByText(/full rebuild swapped in: \d+ ms over \d+ slices/).first()).toBeVisible();

  /** What the build has done since the teleport's load began, oldest first, read off the
   * log (newest first, and capped, so earlier loads' lines are not counted on). */
  const sinceTeleport = () => log.locator('.dev-event > span').allTextContents().then((lines) => {
    const newestFirst = lines.map((line) => line.trim());
    const start = newestFirst.findIndex((line) => /load #\d+ \(teleport\)/.test(line));
    if (start < 0) return [];
    return newestFirst.slice(0, start).reverse().flatMap((line) => {
      if (/ground in after \d+ slices/.test(line)) return ['ground'];
      if (/roads in after \d+ slices/.test(line)) return ['roads'];
      if (/surfaces in after \d+ slices/.test(line)) return ['surfaces'];
      if (/full rebuild swapped in/.test(line)) return ['world'];
      return [];
    });
  });

  const { lng, lat } = TELEPORT_LOCATIONS.find((place) => place.label === 'Ryssbergen South')!;
  expect(await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), { lng, lat })).toBe(true);
  // At once, not at the next restream check, and centred where the player stands.
  await expect(log.getByText(/load #\d+ \(teleport\)/).first()).toBeVisible({ timeout: 5_000 });
  const feetSetDown = (await snapshot()).ball.feetY;

  // The ground first, on its own; the roads next, ahead of the landuse and water.
  await expect.poll(sinceTeleport, { timeout: 120_000 }).toContain('ground');
  expect(await sinceTeleport()).toEqual(['ground']);
  // Stood on the new snapshot's ground, not the old one's coarse far grid it was set down on.
  expect((await snapshot()).ball.feetY).not.toBeCloseTo(feetSetDown, 0);
  await expect.poll(sinceTeleport, { timeout: 240_000 }).toEqual(['ground', 'roads', 'surfaces', 'world']);
});
