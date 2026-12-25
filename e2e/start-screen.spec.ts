import { expect, test, type Page } from '@playwright/test';

import { WORLD_READY_TIMEOUT, leaveTitleForIntro } from './worldReady';

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get() ?? null);

/** Up to the title screen, once the world behind it is up: nothing plays behind it, and
 * the player stands on foot at the start until a choice is made. */
async function gotoTitleScreen(page: Page): Promise<void> {
  await page.goto('/?dev=1');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  await expect(page.getByRole('button', { name: 'New game' })).toBeEnabled({ timeout: 150_000 });
}

/** On to the title screen's MAP, which opens straight onto the map, starting as `mode`
 * (WALK, DRIVE or FLY). */
async function gotoMap(page: Page, mode = 'WALK'): Promise<void> {
  await gotoTitleScreen(page);
  await page.getByRole('button', { name: 'Map' }).click();
  // The map is a lazy chunk, with maplibre behind it: slow the first time on a busy dev server.
  await expect(page.getByRole('dialog')).toBeVisible({ timeout: 90_000 });
  await page.getByRole('group', { name: 'Start as' }).getByRole('button', { name: mode }).click();
}

test('the title screen comes first, and only NEW GAME plays the bus intro', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoTitleScreen(page);
  const title = page.getByRole('navigation', { name: 'Title' });
  await expect(title.getByRole('button')).toHaveText([/NEW GAME/, /LOAD GAME/, /MAP/, /ROAD TRIP|MULTIPLAYER/, /SETTINGS/]);
  // No bus behind the title: the player waits on foot at the start.
  expect((await snapshot(page))?.mode).toBe('foot');
  expect((await snapshot(page))?.phase).toBe('hidden');
  await expect(page.getByRole('button', { name: /wake up/i })).toHaveCount(0);
  // Nothing of the world behind the title, and no loading screen in front of it.
  await expect(page.getByTestId('title-backdrop')).not.toHaveClass(/is-gone/);
  await expect(page.locator('.loading-verse')).toHaveCount(0);
  // The view stands at the start from the first, rather than flying in from the origin.
  const camera = (await snapshot(page))?.camera?.fromRider ?? [0, 0, -1_000];
  expect(Math.hypot(...camera)).toBeLessThan(8);
  // On Djurgården, some 2.5 km north-west of the origin.
  expect((await snapshot(page))?.person.x ?? 0).toBeLessThan(-1_500);
  // The intro plays in the world already loaded: the page stays, and so does what is in it.
  await page.evaluate(() => { (window as { titlePage?: boolean }).titlePage = true; });
  const areas: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/worldcache/areas/')) areas.push(request.url()); });
  await leaveTitleForIntro(page);
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  // Aboard and asleep in the seat until WAKE UP is pressed.
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 90_000 }).toBe('bus');
  await expect(page.getByRole('button', { name: /wake up/i })).toBeVisible({ timeout: 90_000 });
  expect((await snapshot(page))?.seat).toBe('seated');
  expect(await page.evaluate(() => (window as { titlePage?: boolean }).titlePage)).toBe(true);
  expect(areas).toEqual([]);
  await page.getByRole('button', { name: /wake up/i }).click();
  await expect.poll(async () => (await snapshot(page))?.seat, { timeout: 90_000 }).not.toBe('seated');
});

test('MAP walks the player off from a preset place, with no intro', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoMap(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Gamla Stan' }).click();
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 30_000 }).toBe('foot');
  // Gamla Stan is some 6 km west of the origin, twice as far as where the player waited.
  expect((await snapshot(page))?.person.x ?? 0).toBeLessThan(-5_000);
  expect((await snapshot(page))?.phase).toBe('hidden');
  await expect(page.getByRole('button', { name: /wake up/i })).toHaveCount(0);
  await expect(page.locator('main.terminalvelocity-shell')).not.toHaveClass(/is-cinematic/);
});

test('MAP puts the player in a street car of their own with DRIVE', async ({ page }) => {
  test.setTimeout(480_000);
  await gotoMap(page, 'DRIVE');
  await page.getByRole('dialog').getByRole('button', { name: 'Nacka' }).click();
  await expect.poll(async () => (await snapshot(page))?.vehicles?.some((vehicle) => vehicle.kind === 'traffic' && vehicle.id.startsWith('gta-')), { timeout: 60_000 })
    .toBe(true);
  // Through E's own entry, door and all, to the wheel.
  await expect.poll(async () => (await snapshot(page))?.interaction?.phase, { timeout: 150_000 }).toBe('driving');
  expect((await snapshot(page))?.phase).toBe('hidden');
});

test('a game saved from the menu loads back from the title screen at the place it was saved', async ({ page }) => {
  test.setTimeout(600_000);
  await gotoMap(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Gamla Stan' }).click();
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 30_000 }).toBe('foot');
  const saved = (await snapshot(page))?.person;

  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Save & load' }).click();
  await page.getByRole('button', { name: 'Save to slot 1' }).click();
  await expect(page.getByText('Saved just now')).toBeVisible();

  await gotoTitleScreen(page);
  await page.getByRole('button', { name: 'Load game' }).click();
  await page.getByRole('button', { name: 'Load slot 1' }).click();

  // The load reloads the page and skips the title and the intro on the way back in.
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  await expect.poll(async () => {
    const person = (await snapshot(page))?.person;
    return Math.hypot((person?.x ?? 0) - (saved?.x ?? 0), (person?.z ?? 0) - (saved?.z ?? 0));
  }, { timeout: 150_000 }).toBeLessThan(20);
  expect((await snapshot(page))?.mode).toBe('foot');
  await expect(page.getByRole('navigation', { name: 'How to play' })).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
});

test('hiding the tab autosaves, and the autosave loads back from the title screen at that place', async ({ page }) => {
  test.setTimeout(600_000);
  await gotoMap(page);
  await page.getByRole('dialog').getByRole('button', { name: 'Gamla Stan' }).click();
  await expect.poll(async () => (await snapshot(page))?.mode, { timeout: 30_000 }).toBe('foot');
  const saved = (await snapshot(page))?.person;

  // The tab hidden, as a switch to another app does: the autosave is written then, not a
  // minute later on the timer.
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.evaluate(() => { delete (document as { visibilityState?: unknown }).visibilityState; });
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: 'Save & load' }).click();
  await expect(page.getByRole('button', { name: 'Load autosave' })).toBeVisible();
  // Nothing was written over a manual slot.
  await expect(page.getByRole('button', { name: 'Load slot 1' })).toBeDisabled();

  await gotoTitleScreen(page);
  await page.getByRole('button', { name: 'Load game' }).click();
  await page.getByRole('button', { name: 'Load autosave' }).click();

  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  await expect.poll(async () => {
    const person = (await snapshot(page))?.person;
    return Math.hypot((person?.x ?? 0) - (saved?.x ?? 0), (person?.z ?? 0) - (saved?.z ?? 0));
  }, { timeout: 150_000 }).toBeLessThan(20);
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
});
