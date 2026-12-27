import { expect, test } from '@playwright/test';

import { openFromMenu, WORLD_READY_TIMEOUT } from './worldReady';

test('/new starts a new game past the title, on the default settings, once', async ({ page }) => {
  test.setTimeout(480_000);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('e2e:start-link')) return;
    sessionStorage.setItem('e2e:start-link', '1');
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ weather: 'rain' }));
  });
  await page.goto('/new?dev=1');
  await expect(page).toHaveURL(/\/\?dev=1$/);
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /wake up/i })).toBeVisible({ timeout: WORLD_READY_TIMEOUT });
  expect(await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode)).toBe('bus');
  expect(await page.evaluate(() => localStorage.getItem('terminalvelocity:user-settings'))).not.toContain('rain');
});

test('a place\'s name starts the game there, from an origin of its own', async ({ page }) => {
  test.setTimeout(480_000);
  // Never the real search: its usage policy is for players.
  const asked: string[] = [];
  await page.route('https://nominatim.openstreetmap.org/**', (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('q') ?? '');
    return route.fulfill({ json: [{ lat: '48.8656', lon: '2.3212' }] });
  });
  await page.goto('/place_de+la%20Concorde?dev=1');
  await expect(page).toHaveURL(/\/\?dev=1$/, { timeout: 60_000 });
  expect(new Set(asked)).toEqual(new Set(['place de la Concorde']));
  // The game itself, not the page that looked the place up, which has no curtain either.
  await expect(page.locator('main.terminalvelocity-shell')).toBeVisible({ timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode ?? null), { timeout: WORLD_READY_TIMEOUT }).toBe('foot');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  const rider = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get());
  expect(Math.hypot(rider!.person.x, rider!.person.z)).toBeLessThan(60);
});

test('/test starts the automatic speed test', async ({ page }) => {
  test.setTimeout(480_000);
  await page.goto('/test');
  await expect(page).toHaveURL(/\/$/, { timeout: 60_000 });
  await expect(page.getByRole('status', { name: 'Automatic speed test' })).toContainText('Speed test 1/3', { timeout: 60_000 });
  // Stopped, it goes to the title: a link has left no game to go back to.
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('navigation', { name: 'Title' })).toBeVisible({ timeout: 60_000 });
});

test('/me starts the game where the player is, and the menu takes them there again', async ({ page, context }) => {
  test.setTimeout(480_000);
  const mode = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode ?? null);
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ longitude: 18.0715, latitude: 59.3145 });
  await page.goto('/me?dev=1');
  await expect(page.locator('main.terminalvelocity-shell')).toBeVisible({ timeout: 60_000 });
  await expect.poll(mode, { timeout: WORLD_READY_TIMEOUT }).toBe('foot');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  const at = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.person ?? null);
  // Medborgarplatsen is some 6 km west of the origin, and the player waits there for the resume.
  await expect.poll(async () => (await at())?.x ?? 0, { timeout: 60_000 }).toBeLessThan(-5_500);
  const before = (await at())!;
  // 0.004 degrees of latitude are 445 m north, which is -z.
  await context.setGeolocation({ longitude: 18.0715, latitude: 59.3185 });
  await openFromMenu(page, 'Travel to my location');
  await expect.poll(async () => before.z - ((await at())?.z ?? before.z), { timeout: 60_000 }).toBeGreaterThan(350);
});
