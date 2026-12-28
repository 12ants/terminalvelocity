import { expect, test, type Page } from '@playwright/test';

import { WORLD_READY_TIMEOUT } from './worldReady';

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get() ?? null);

/** The origin the page is playing from, read off the module the game itself imported. */
const playedFrom = (page: Page) => page.evaluate(async () => {
  // Vite serves this path to the page; held in a variable so tsc does not try to resolve it
  // from disk, and typed against the same module by its source path.
  const path = '/src/game/worldOrigin.ts';
  const module: typeof import('../src/game/worldOrigin') = await import(path);
  return { origin: module.WORLD_ORIGIN, atHome: module.AT_HOME };
});

/** Place de la Concorde: open paving, 1550km from the home origin in Nacka. */
const PARIS = { lng: 2.3212, lat: 48.8656 };
const HOME = { lng: 18.176857, lat: 59.309383 };

test('a far place is played from an origin of its own, and the map in play goes back home', async ({ page }) => {
  test.setTimeout(600_000);
  // The resume a far jump leaves before its reload (App's jumpFar), left once: the reload
  // back home must not find it again. In the sedan, as a page from before it was removed
  // left it: that is one of the street's cars now.
  await page.addInitScript((place) => {
    if (sessionStorage.getItem('e2e:far-start')) return;
    sessionStorage.setItem('e2e:far-start', '1');
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 13, vehicle: 'sedan' }));
  }, PARIS);
  await page.goto('/?dev=1');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });

  // Straight there, past the title, measured from Paris rather than from Nacka.
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  expect(await playedFrom(page)).toEqual({ origin: PARIS, atHome: false });
  // At the wheel of the car the jump was made in, parked where the player was set down,
  // which is the origin itself.
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 90_000 }).toBe('vehicle');
  const there = (await snapshot(page))!;
  expect(there.vehicles?.map((vehicle) => vehicle.kind)).toEqual(['traffic']);
  expect(Math.hypot(there.person.x, there.person.z)).toBeLessThan(30);

  // Home through the map in play: Gamla Stan is a continent away from this origin, so the
  // page reloads onto the home one.
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'Open map' }).click();
  // The map is a lazy chunk, with maplibre behind it: slow the first time on a busy dev server.
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 90_000 });
  await Promise.all([
    page.waitForEvent('load', { timeout: 60_000 }),
    page.getByRole('dialog').getByRole('button', { name: 'Gamla Stan' }).click(),
  ]);
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  expect(await playedFrom(page)).toEqual({ origin: HOME, atHome: true });
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 90_000 }).toBe('vehicle');
  // Gamla Stan is some 6km west of the home origin.
  expect((await snapshot(page))!.person.x).toBeLessThan(-2_000);
});
