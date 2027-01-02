import { expect, test } from '@playwright/test';
import { START_LOCATION } from '../src/game/config';
import { localToLngLat } from '../src/world/geo';
import { BESIDE_OFFSET } from '../src/game/gameplayConfig';
import { gotoWorldReady, skipTitle } from './worldReady';

for (const [kind, label] of [['traffic', '90s saloon'], ['helicopter', 'Helicopter'], ['airplane', 'Airplane']] as const) {
  test(`${label} animates boarding, shows the driver, and returns to walking`, async ({ page }) => {
    // A full board and exit, minutes of wall clock under software WebGL.
    test.setTimeout(480_000);
    // On foot at a saved place: the driver lets nobody off the opening bus until spoken to.
    // At the start, so the staging spot below is in the world already built: a helicopter
    // spawned kilometres off lands on no ground and is lifted when it arrives.
    await skipTitle(page, START_LOCATION);
    await gotoWorldReady(page, '/?dev=1', { start: false });
    const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
    const staging = localToLngLat(START_LOCATION, { x: 32, z: 32 });
    if (kind !== 'traffic') await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), staging);
    await page.keyboard.press('n');
    await page.getByRole('button', { name: `Spawn ${label}`, exact: true }).click();
    await expect.poll(async () => (await snapshot()).vehicles?.some((vehicle) => vehicle.kind === kind), { timeout: 30_000 }).toBe(true);
    const before = await snapshot();
    const vehicle = before.vehicles!.find((entry) => entry.kind === kind)!;
    const [x, , z] = vehicle.entrances[0];
    // The public map teleport places the walker beside the recalled original car.
    const location = localToLngLat(START_LOCATION, {
      x: x + Math.cos(before.person.heading) * BESIDE_OFFSET,
      z: z - Math.sin(before.person.heading) * BESIDE_OFFSET,
    });
    await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), location);
    await page.keyboard.press('e');
    await expect.poll(async () => (await snapshot()).interaction?.phase !== undefined, { timeout: 10_000 }).toBe(true);
    // Repeated input during boarding cannot start an exit.
    await page.keyboard.press('e');
    await expect.poll(async () => (await snapshot()).interaction?.phase, { timeout: 90_000 }).toBe('entering');
    await page.screenshot({ path: `test-results/gta-${kind}-enter.png` });
    await expect.poll(async () => (await snapshot()).interaction?.phase, { timeout: 90_000 }).toBe('driving');
    expect((await snapshot()).interaction?.visible).toBe(true);
    expect((await snapshot()).vehicles!.find((entry) => entry.id === vehicle.id)!.position[1]).toBeLessThan(vehicle.position[1] + 1);
    await page.screenshot({ path: `test-results/gta-${kind}-driver.png` });
    await page.keyboard.press('e');
    await expect.poll(async () => (await snapshot()).mode, { timeout: 90_000 }).toBe('foot');
    expect((await snapshot()).interaction).toBeNull();
    await page.screenshot({ path: `test-results/gta-${kind}-exit.png` });
  });
}

test('removing a vehicle during boarding releases the walker', async ({ page }) => {
  await skipTitle(page);
  await gotoWorldReady(page, '/?dev=1', { start: false });
  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  await page.keyboard.press('n');
  await page.getByRole('button', { name: 'Spawn 90s saloon', exact: true }).click();
  await expect.poll(async () => (await snapshot()).vehicles?.length, { timeout: 30_000 }).toBe(1);
  const before = await snapshot();
  const [x, , z] = before.vehicles![0].entrances[0];
  const location = localToLngLat(START_LOCATION, {
    x: x + Math.cos(before.person.heading) * BESIDE_OFFSET,
    z: z - Math.sin(before.person.heading) * BESIDE_OFFSET,
  });
  await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), location);
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot()).interaction !== null).toBe(true);
  await page.keyboard.press('n');
  await page.getByRole('button', { name: 'Remove spawned vehicles', exact: true }).click();
  await expect.poll(async () => (await snapshot()).mode).toBe('foot');
  expect((await snapshot()).interaction).toBeNull();
  expect((await snapshot()).vehicles).toHaveLength(0);
});
