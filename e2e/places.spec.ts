import { expect, test } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

/**
 * A filling station on the map is a place to walk into (world/places, game/places): built
 * round the player from its POI, its door opened with E, stood in, and its fridge searched
 * for the one thing worth having, which is still gone after a reload. Resumed on foot by the
 * Ingo station in Nacka, a few hundred metres from the start, on the shipped tiles.
 */
test('walks into an abandoned filling station off the map, through its door, to its fridge @lean', async ({ page }) => {
  test.setTimeout(360_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
  }, { place: { lng: 18.17649, lat: 59.31211 } });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const places = () => page.evaluate(() => window.__TERMINALVELOCITY_PLACES__?.places() ?? []);
  const station = async () => (await places()).find((place) => place.kind === 'fuel' && place.solid) ?? null;
  await expect.poll(async () => (await station())?.id ?? null, { timeout: 60_000 }).not.toBeNull();
  const found = (await station())!;
  const prompt = () => page.evaluate(() => window.__TERMINALVELOCITY_PLACES__!.prompt());
  const standIn = (x: number, z: number, heading: number) => page.evaluate(
    ({ x: px, y, z: pz, heading: h }) => window.__TERMINALVELOCITY_TUNNELS__!.standIn(px, y, pz, h),
    { x, y: found.floorY + 0.5, z, heading },
  );

  // At the door from the street, facing in.
  const facingIn = Math.atan2(-found.door.outwardX, -found.door.outwardZ);
  expect(await standIn(found.door.x + found.door.outwardX * 0.4, found.door.z + found.door.outwardZ * 0.4, facingIn)).toBe(true);
  if (found.door.state !== 'smashed') {
    await expect.poll(prompt, { timeout: 10_000 }).toMatch(/^E · (OPEN|CLOSE) THE DOOR$/);
    if ((await prompt()) === 'E · OPEN THE DOOR') {
      await page.keyboard.press('e');
      await expect.poll(async () => (await places()).find((place) => place.id === found.id)?.door.open, { timeout: 10_000 }).toBe(1);
    }
  }

  // Inside, at the fridge, or the shelves where there is none.
  const spot = found.spots.find((candidate) => candidate.kind === 'fridge') ?? found.spots.find((candidate) => candidate.kind === 'shelves')!;
  expect(await standIn(spot.x, spot.z, facingIn + Math.PI)).toBe(true);
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_PLACES__!.inside()), { timeout: 10_000 }).toBe(true);
  await expect.poll(prompt, { timeout: 10_000 }).toBe(spot.kind === 'fridge' ? 'E · OPEN THE FRIDGE' : 'E · SEARCH THE SHELVES');
  await page.keyboard.press('e');
  await expect(page.locator('.hud-speech')).not.toBeEmpty({ timeout: 10_000 });
  // Kept, not drunk on the spot: the find tops up the matching stack in the inventory.
  const carried = await page.evaluate(() => window.__TERMINALVELOCITY_COMBAT__!.inventory());
  const expectedItem = spot.kind === 'fridge' ? 'energy-drink' : 'chocolate';
  expect(carried.find((slot) => slot?.item === expectedItem)?.count).toBe(2);

  // Remembered over a reload (placeSave.ts): the find is gone, and the door as it was left.
  const door = (await places()).find((place) => place.id === found.id)!.door.open;
  await page.reload();
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: 120_000 });
  await expect.poll(async () => (await station())?.id ?? null, { timeout: 60_000 }).toBe(found.id);
  expect((await station())!.door.open).toBe(door);
  // Asked until it takes: the place can be up some frames before the player is on foot.
  await expect.poll(() => standIn(spot.x, spot.z, facingIn + Math.PI), { timeout: 20_000 }).toBe(true);
  await expect.poll(prompt, { timeout: 10_000 }).toBe(spot.kind === 'fridge' ? 'E · OPEN THE FRIDGE' : 'E · SEARCH THE SHELVES');
  await page.keyboard.press('e');
  await expect(page.locator('.hud-speech')).toHaveText('Nothing else here.', { timeout: 10_000 });
});
