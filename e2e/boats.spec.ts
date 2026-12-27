import { expect, test } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

/**
 * The moored boats (boatField.ts): that the running app finds the quays in the map's own
 * water and lays boats along them, and that one can be boarded, driven off and left. How
 * they float, steer and stop at a shore is tests/game/vehicles/boats.test.ts.
 */
test('a boat moored at Nybroviken can be boarded, driven and left @lean', async ({ page }) => {
  test.setTimeout(420_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place: { lng: 18.0826, lat: 59.3318 }, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const boats = () => page.evaluate(() => window.__TERMINALVELOCITY_TRAFFIC__?.boats() ?? []);
  await expect.poll(async () => (await boats()).length, { timeout: 150_000 }).toBeGreaterThan(3);
  // Not a ship: it takes longer than this test waits to get under way.
  const first = (await boats()).find(({ model }) => !model?.startsWith('ship_'))!;
  const boat = async () => (await boats()).find(({ id }) => id === first.id);
  const rider = () => page.evaluate(() => {
    const state = window.__TERMINALVELOCITY_BUS_RIDER__!.get();
    return { mode: state?.mode, phase: state?.interaction?.phase ?? null };
  });
  expect(await page.evaluate((id) => window.__TERMINALVELOCITY_TRAFFIC__!.board(id), first.id)).toBe(true);
  await expect.poll(async () => (await rider()).phase, { timeout: 120_000 }).toBe('driving');

  // Moored bow to stern in a row, so astern is as likely to be the open way as ahead.
  for (const key of ['w', 's']) {
    await page.keyboard.down(key);
    await page.waitForTimeout(6_000);
    await page.keyboard.up(key);
  }
  await expect.poll(async () => {
    const now = await boat();
    return now ? Math.hypot(now.x - first.x, now.z - first.z) : 0;
  }, { timeout: 60_000 }).toBeGreaterThan(1);
  // Still afloat: a boat left to the physics ground climbs the quay beside it.
  expect(Math.abs((await boat())!.y - first.y)).toBeLessThan(0.4);

  await page.keyboard.press('e');
  await expect.poll(async () => (await rider()).mode, { timeout: 60_000 }).toBe('foot');
});
