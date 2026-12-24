import { expect, test, type Page } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

/** Every URL the page asks for, in order, from before the first navigation. */
function recordRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => urls.push(request.url()));
  return urls;
}

test('the first load stands on the shipped ground, fetches no blob and no tile index, and marks its stages @lean', async ({ page }) => {
  const requests = recordRequests(page);
  await gotoWorldReady(page, '/', { start: false });

  // The blob form is switched off, so neither its GLB nor the Draco decoder it alone needs.
  expect(requests.filter((url) => /blobCharacter|draco_/.test(url))).toEqual([]);
  // Hills defaults to Real: the start's ground ships with the game, baked where the release
  // build has run and as terrain tiles where it has not, and none is fetched from Mapterhorn.
  const baked = requests.some((url) => /worldcache\/areas\/djurg-rden\.ground-/.test(url));
  const tiles = requests.some((url) => /worldcache\/elevation\/13\//.test(url));
  expect({ baked, tiles }).toEqual({ baked, tiles: !baked });
  expect(requests.filter((url) => /mapterhorn/.test(url))).toEqual([]);
  // The shipped tiles are read without waiting on openfreemap's TileJSON.
  expect(requests.filter((url) => /openfreemap\.org\/planet/.test(url))).toEqual([]);
  expect(await page.evaluate(() => performance.getEntriesByName('terminalvelocity:load', 'measure').length)).toBe(1);
});

test('a load at Hills 0 fetches no ground, and turning Hills up brings it back under the player', async ({ page }) => {
  test.setTimeout(420_000);
  const requests = recordRequests(page);
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    // Flat, chosen (stamped, so not moved onto the default): only on the first load, as
    // turning Hills up loads the place again under the options it saved.
    if (!localStorage.getItem('terminalvelocity:render-options')) {
      localStorage.setItem('terminalvelocity:render-options', JSON.stringify({ revision: 9, terrain: { elevation: 0 } }));
    }
  });
  // On foot at the start through MAP, not on the opening bus, so the feet stay where the
  // ground is measured.
  await gotoWorldReady(page, '/?dev=1', { start: false });
  await page.getByRole('button', { name: 'Map' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Nacka' }).click();
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  const feetY = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!.ball.feetY);
  // The flat world: feet on the landuse relief's few centimetres, and its elevation grid
  // ignored, so nothing to fetch or resample.
  await expect.poll(feetY, { timeout: 60_000 }).toBeLessThan(2);
  expect(requests.filter((url) => /worldcache\/elevation\/|\.ground-|mapterhorn/.test(url))).toEqual([]);

  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'World settings' }).click();
  await page.getByRole('group', { name: 'Hills' }).getByRole('button', { name: 'Real' }).click();

  // The start stands some 31m over the sea on the surveyed ground; the snapshot loaded
  // flat had none to raise, so the same place is loaded again with it.
  await expect.poll(feetY, { timeout: 180_000 }).toBeGreaterThan(10);
  expect(requests.some((url) => /worldcache\/elevation\/|nacka\.ground-/.test(url))).toBe(true);
});
