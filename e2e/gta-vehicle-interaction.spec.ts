import { expect, test } from '@playwright/test';
import { START_LOCATION } from '../src/game/config';
import { localToLngLat } from '../src/world/geo';
import { CAR } from '../src/game/gameplayConfig';
import { startFromOpening } from './worldReady';

for (const [kind, label] of [['traffic', '90s saloon'], ['helicopter', 'Helicopter'], ['airplane', 'Airplane']] as const) {
  test(`${label} animates boarding, shows the driver, and returns to walking`, async ({ page }) => {
    // Off the opening bus and waiting for it to pull away, then a full board and exit: each
    // case ran 4.9-5.0 minutes under software WebGL, against the 300 s default, and timed
    // out a different vehicle each run. The other opening-ride specs allow 480 s.
    test.setTimeout(480_000);
    await page.goto('/?dev=1');
    await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: 240_000 });
    const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
    // The opening ride can board after the curtain lifts; until it is started, B is
    // swallowed by the film.
    await startFromOpening(page);
    if ((await snapshot()).mode === 'bus') {
      await page.keyboard.press('b');
      await expect.poll(async () => (await snapshot()).mode, { timeout: 120_000 }).toBe('foot');
      // Set down beside the bus, the car would be spawned with its driver's door against
      // the bus's flank, and the exit rightly refused as blocked. Let the bus pull away,
      // gone once it starts to: its 80m drive is minutes of wall clock under software WebGL.
      await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.sendBusAway());
      await expect.poll(async () => (await snapshot()).phase, { timeout: 180_000 }).toBe('hidden');
    }
    // Keep the car at the initial origin to guard against a hidden bus collider.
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
      x: x + Math.cos(before.person.heading) * CAR.alightSideOffset,
      z: z - Math.sin(before.person.heading) * CAR.alightSideOffset,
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
  await page.goto('/?dev=1');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: 240_000 });
  const snapshot = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
  await startFromOpening(page);
  if ((await snapshot()).mode === 'bus') {
    await page.keyboard.press('b');
    await expect.poll(async () => (await snapshot()).mode, { timeout: 120_000 }).toBe('foot');
  }
  await page.keyboard.press('n');
  await page.getByRole('button', { name: 'Spawn 90s saloon', exact: true }).click();
  await expect.poll(async () => (await snapshot()).vehicles?.length, { timeout: 30_000 }).toBe(1);
  const before = await snapshot();
  const [x, , z] = before.vehicles![0].entrances[0];
  const location = localToLngLat(START_LOCATION, {
    x: x + Math.cos(before.person.heading) * CAR.alightSideOffset,
    z: z - Math.sin(before.person.heading) * CAR.alightSideOffset,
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
