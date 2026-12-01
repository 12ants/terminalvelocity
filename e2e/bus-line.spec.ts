import { expect, test } from '@playwright/test';

test('opens and closes the bus route picker', async ({ page }) => {
  test.setTimeout(180_000);

  await page.route('https://**/*', (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  await page.goto('/');
  await expect(page.locator('canvas')).toBeVisible();

  await page.keyboard.press('b');
  // BusOverMap is lazy-loaded and pulls in maplibre-gl (~1MB unminified in dev) on
  // its first-ever import in this page; that one-time fetch/eval cost is variable
  // enough under SwiftShader that the default 5s expect timeout flakes.
  await expect(page.getByText('BUS LINE')).toBeVisible({ timeout: 20_000 });
  // The start is already pinned at the player, so the planner opens asking only
  // for a destination.
  await expect(page.getByText(/pick a destination/i)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Set start' })).toBeVisible();

  await page.getByRole('button', { name: 'Cancel' }).evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByText('BUS LINE')).toHaveCount(0);

  // One keyboard-open plus an in-overlay close covers the integration without
  // immediately constructing a second WebGL map in the same SwiftShader page.
});
