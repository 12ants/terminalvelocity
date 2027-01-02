import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { gotoWorldReady } from './worldReady';

/**
 * The fight, in the real game: 2 draws the pistol, an enemy put down ahead of the walker
 * comes in, and R held kills it. Every rule underneath is unit tested (tests/game/combat/);
 * this is the check that the keys, the runtime's tick, the physics world's raycast and the
 * HUD are joined up.
 *
 * Quick because it never rides the bus: a saved resume puts the player on foot at the
 * start as soon as the world is up, as street-follow.spec.ts does.
 */
test('the pistol, given and loaded, kills an enemy, and the HUD and the inventory say so @lean', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 13 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ enemies: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const rider = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  const combat = () => page.evaluate(() => window.__TERMINALVELOCITY_COMBAT__!.get()!);
  await expect.poll(async () => (await rider()).mode, { timeout: 30_000 }).toBe('foot');

  await page.keyboard.press('2');
  await expect.poll(async () => (await combat()).weapon, { timeout: 30_000 }).toBe('pistol');
  await expect(page.getByRole('meter', { name: 'Health' })).toBeVisible();
  await expect(page.getByText('PISTOL 100', { exact: true })).toBeVisible();

  expect(await page.evaluate(() => window.__TERMINALVELOCITY_COMBAT__!.spawnAhead(6))).toBe(true);
  await page.keyboard.down('r');
  try {
    // A magazine at 0.28 s a shot is under two seconds of game time, which under
    // software WebGL can be many seconds of wall clock.
    await expect.poll(async () => (await combat()).kills, { timeout: 120_000 }).toBeGreaterThanOrEqual(1);
  } finally {
    await page.keyboard.up('r');
  }
  expect((await combat()).shots).toBeGreaterThanOrEqual(3);
  await expect(page.getByText(/^KILLS [1-9]/)).toBeVisible();
  // A round a shot, out of the inventory; the HUD and the panel read the same count. Not
  // an exact one: one killed at arm's length can leave rounds at the walker's feet.
  const left = (await combat()).ammo!;
  await expect(page.getByText(`PISTOL ${left}`, { exact: true })).toBeVisible();

  await page.keyboard.press('i');
  const panel = page.getByRole('dialog', { name: 'Inventory' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: `Slot 2: PISTOL, ${left}, in hand` })).toBeVisible();
  await expect(panel.getByRole('button', { name: `Slot 4: PISTOL ROUNDS, ${left}` })).toBeVisible();
  await page.keyboard.press('i');
  await expect(panel).toHaveCount(0);

  // The scope goes up over the view and comes down with the weapon; and a rocket is fired.
  await page.keyboard.press('5');
  await expect.poll(async () => (await combat()).weapon, { timeout: 30_000 }).toBe('sniper');
  await page.keyboard.press('q');
  await expect(page.getByTestId('scope')).toBeVisible();
  await page.keyboard.press('6');
  await expect(page.getByTestId('scope')).toHaveCount(0);
  await expect(page.getByText('RPG 10', { exact: true })).toBeVisible();
  await page.keyboard.down('r');
  try {
    await expect.poll(async () => (await combat()).ammo, { timeout: 60_000 }).toBeLessThan(10);
  } finally {
    await page.keyboard.up('r');
  }
});
