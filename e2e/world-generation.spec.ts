import { expect, test, type Page } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

/** A "built/input" row of the performance monitor's World build section: what the last
 * build drew of what the world handed it. */
async function counts(page: Page, row: 'Buildings' | 'Roads'): Promise<{ built: number; input: number }> {
  const value = await page.getByRole('region', { name: 'Performance monitor' })
    .locator('.dev-row', { hasText: row }).locator('.dev-row-value').innerText();
  const [built, input] = value.split('/').map(Number);
  return { built, input };
}

test('the world settings choose how many buildings and which roads the world is built from', async ({ page }) => {
  // Each choice rebuilds the world, synchronously, under software WebGL.
  test.setTimeout(420_000);
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true, showDevPerf: true }));
  });
  // On foot at the start through MAP, not on the opening bus: the ride carries the player
  // on, the world is streamed again around them, and the counts this compares move with it.
  await gotoWorldReady(page, '/?dev=1', { start: false });
  await page.getByRole('button', { name: 'Map' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Nacka' }).click();
  await expect(page.getByRole('navigation', { name: 'Title' })).toHaveCount(0);
  await expect.poll(async () => (await counts(page, 'Buildings')).input, { timeout: 60_000 }).toBeGreaterThan(0);
  const buildings = await counts(page, 'Buildings');
  const roads = await counts(page, 'Roads');

  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'World settings' }).click();
  const choose = (group: string, choice: string) => page.getByRole('group', { name: group })
    .getByRole('button', { name: choice }).click();

  await choose('Buildings', 'None');
  await expect.poll(() => counts(page, 'Buildings'), { timeout: 120_000 }).toEqual({ built: 0, input: 0 });
  await choose('Roads', 'Main');
  await expect.poll(async () => (await counts(page, 'Roads')).input, { timeout: 120_000 }).toBeLessThan(roads.input);
  await choose('Buildings', 'All');
  await expect.poll(async () => (await counts(page, 'Buildings')).input, { timeout: 120_000 }).toBe(buildings.input);
});
