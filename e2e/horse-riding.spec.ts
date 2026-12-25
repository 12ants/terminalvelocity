import { expect, test } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { gotoWorldReady } from './worldReady';

/**
 * The horse in the real game: E walks over and climbs on, the body is on its back rather
 * than gone, W rides it, Space jumps it, a pistol fired from up there kills, and E gets down again. The
 * poses and the gaits are unit tested; this is the check that they are joined up.
 */
test('the horse is mounted, ridden, jumped, shot from and got off @lean', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 13 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ enemies: true }));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const rider = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  const horse = async () => (await rider()).horse ?? null;
  const combat = () => page.evaluate(() => window.__TERMINALVELOCITY_COMBAT__!.get()!);
  await expect.poll(async () => (await rider()).mode, { timeout: 30_000 }).toBe('foot');

  await page.keyboard.press('n');
  await page.getByRole('button', { name: 'Spawn Horse' }).click();
  await expect.poll(horse, { timeout: 60_000 }).not.toBeNull();
  await page.keyboard.press('Escape');

  await page.keyboard.press('e');
  await expect.poll(async () => (await horse())?.mode, { timeout: 90_000 }).toBe('mounted');
  expect((await rider()).mode).toBe('horse');
  // Sat on it: his hips just over its back, not left on the pavement or hidden.
  const sat = (await horse())!;
  expect(Math.hypot(sat.hips![0] - sat.seat[0], sat.hips![2] - sat.seat[2])).toBeLessThan(0.25);
  expect(sat.hips![1] - sat.seat[1]).toBeGreaterThan(0);
  expect(sat.hips![1] - sat.seat[1]).toBeLessThan(0.35);

  await page.keyboard.press('2');
  await expect.poll(async () => (await combat()).weapon, { timeout: 30_000 }).toBe('pistol');
  expect(await page.evaluate(() => window.__TERMINALVELOCITY_COMBAT__!.spawnAhead(8))).toBe(true);
  await page.keyboard.down('r');
  try {
    await expect.poll(async () => (await combat()).kills, { timeout: 120_000 }).toBeGreaterThanOrEqual(1);
  } finally {
    await page.keyboard.up('r');
  }
  expect((await rider()).mode).toBe('horse');

  const from = (await horse())!.position;
  await page.keyboard.down('w');
  try {
    await expect.poll(async () => {
      const { position } = (await horse())!;
      return Math.hypot(position[0] - from[0], position[2] - from[2]);
    }, { timeout: 90_000 }).toBeGreaterThan(3);
    await page.keyboard.down('Space');
    await expect.poll(async () => (await horse())!.vy, { timeout: 60_000, intervals: [20] }).not.toBeNull();
  } finally {
    await page.keyboard.up('Space');
    await page.keyboard.up('w');
  }
  await expect.poll(async () => (await horse())!.vy, { timeout: 60_000 }).toBeNull();

  await page.keyboard.press('e');
  await expect.poll(async () => (await rider()).mode, { timeout: 90_000 }).toBe('foot');
  const left = (await horse())!;
  expect(left.mode).toBe('idle');
  const { person } = await rider();
  expect(Math.hypot(person.x - left.position[0], person.z - left.position[2])).toBeLessThan(1.6);
});
