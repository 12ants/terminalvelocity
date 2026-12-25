import { expect, test, type Page } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get() ?? null);

/** Items placed around the player, once there are some. */
async function placedItems(page: Page): Promise<number[]> {
  await expect.poll(async () => (await snapshot(page))?.ball.itemKeys.length ?? 0, { timeout: 120_000 })
    .toBeGreaterThan(0);
  return (await snapshot(page))!.ball.itemKeys;
}

/** Every page starts on foot on Södermalm, some 40m from an item, as a loaded save does: only
 * one square in 250 has one (ITEM_CELL_CHANCE), and none is near the title's start. Nor is it
 * through NEW GAME, which erases saved progress without asking. */
async function gotoItem(page: Page): Promise<void> {
  await gotoWorldReady(page, '/?dev=1', { start: false });
}

test('a saved stamina maximum and collected items survive a reload', async ({ page }) => {
  test.setTimeout(600_000);
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place: { lng: 18.078948, lat: 59.313853 }, timeOfDay: 12 }));
  });
  await gotoItem(page);
  const before = await placedItems(page);
  const fresh = (await snapshot(page))!;
  expect(fresh.ball.staminaMax).toBe(100);

  // Written the way App writes it, through the module itself, so the spec does not have
  // to know the save's shape or the origin it is scoped to.
  await page.evaluate(async (collected) => {
    // Vite serves these paths to the page; held in variables so tsc does not try to
    // resolve them from disk, and typed against the same modules by their source path.
    const savePath = '/src/game/player/staminaSave.ts';
    const configPath = '/src/game/config.ts';
    const save: typeof import('../src/game/player/staminaSave') = await import(savePath);
    const config: typeof import('../src/game/config') = await import(configPath);
    save.saveStaminaSave(localStorage, save.staminaSaveScope(config.START_LOCATION), { max: 175, collected });
  }, before);

  await gotoItem(page);
  // Not placedItems: the player stands where they stood, where the items saved
  // as collected were placed, so none being placed can be the right answer. A few seconds of game
  // time is long enough for a placement to have run.
  await expect.poll(async () => (await snapshot(page))?.simSeconds ?? 0, { timeout: 120_000 }).toBeGreaterThan(3);
  const restored = (await snapshot(page))!;
  const after = restored.ball.itemKeys;
  console.log(`placed before ${before.length}, after ${after.length}; saved ids placed again: ${after.filter((key) => before.includes(key)).length}`);
  expect(restored.ball.staminaMax).toBe(175);
  // Starts full at the saved maximum.
  expect(restored.ball.stamina).toBe(175);
  // Nothing saved as collected is out again.
  expect(after.filter((key) => before.includes(key))).toEqual([]);

  // And a corrupt save is a fresh start, not a broken game.
  await page.evaluate(() => localStorage.setItem('terminalvelocity.stamina.v1', '{"max":'));
  await gotoItem(page);
  await expect.poll(async () => (await snapshot(page))?.ball.staminaMax ?? null, { timeout: 60_000 }).toBe(100);
});
