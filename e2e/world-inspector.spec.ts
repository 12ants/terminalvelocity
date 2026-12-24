import { expect, test, type Page } from '@playwright/test';

import { gotoWorldReady } from './worldReady';

/** Past the title screen, which has no menu, onto the pavement of a named street. */
async function resumeInTown(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place: { lng: 18.0715, lat: 59.3145 }, timeOfDay: 12 }));
  });
  await gotoWorldReady(page, '/', { start: false });
}

/** The inspector from the game menu, the way in on a touch screen, where the action bar
 * gives the top of the screen back to the view. */
async function openInspector(page: Page): Promise<void> {
  const press = (locator: ReturnType<Page['getByRole']>) => locator.evaluate((button: HTMLButtonElement) => button.click());
  await press(page.getByRole('button', { name: 'Menu', exact: true }));
  const menu = page.getByRole('navigation', { name: 'Game menu' });
  await press(menu.getByRole('button', { name: 'Player', exact: true }));
  await press(menu.getByRole('button', { name: 'Inspect world' }));
}

test('the menu opens the rendered-world inspector without opening the teleport map', async ({ page }) => {
  test.setTimeout(240_000);
  await resumeInTown(page);
  await openInspector(page);

  await expect(page.getByRole('complementary', { name: 'Rendered world inspector' })).toBeVisible();
  await expect(page.locator('.overlay-panel')).toHaveCount(0);

  await expect(page.getByRole('complementary', { name: 'Rendered world inspector' }).getByRole('heading')).toBeVisible({ timeout: 60_000 });

  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  await expect(page.getByRole('complementary', { name: 'Rendered world inspector' })).toHaveCount(0);
});

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test('on a touch screen the inspector reads what the view is aimed at, not the player in front', async ({ page }) => {
  test.setTimeout(240_000);
  await resumeInTown(page);
  await openInspector(page);
  const inspector = page.getByRole('complementary', { name: 'Rendered world inspector' });
  const name = inspector.getByRole('heading');
  await expect(name).toBeVisible({ timeout: 60_000 });
  await expect(name).not.toHaveText('Player');
  await inspector.getByRole('button', { name: 'Close inspector' }).click();
  await expect(inspector).toHaveCount(0);
});
