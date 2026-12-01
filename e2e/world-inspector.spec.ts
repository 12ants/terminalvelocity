import { expect, test, type Page } from '@playwright/test';

/** The inspector from the game menu, the way in on a touch screen, where the action bar
 * gives the top of the screen back to the view. */
async function openInspector(page: Page): Promise<void> {
  // Clicked from inside the page, as before: the spec does not wait for the world, whose
  // loading curtain would otherwise take the clicks.
  const press = (locator: ReturnType<Page['getByRole']>) => locator.evaluate((button: HTMLButtonElement) => button.click());
  await press(page.getByRole('button', { name: 'Menu', exact: true }));
  const menu = page.getByRole('navigation', { name: 'Game menu' });
  await press(menu.getByRole('button', { name: 'Player' }));
  await press(menu.getByRole('button', { name: 'Inspect world' }));
}

test('the menu opens the rendered-world inspector without opening the teleport map', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('three-world')).toBeVisible();
  await openInspector(page);

  await expect(page.getByRole('complementary', { name: 'Rendered world inspector' })).toBeVisible();
  await expect(page.locator('.overlay-panel')).toHaveCount(0);

  await expect(page.getByText('Nothing under pointer.')).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  await expect(page.getByRole('complementary', { name: 'Rendered world inspector' })).toHaveCount(0);
});

test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

test('touch mode provides a centered inspection action', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('three-world')).toBeVisible();
  await openInspector(page);
  const touchControls = page.getByRole('region', { name: 'Touch controls' });
  await expect(touchControls.getByRole('button', { name: 'Inspect here' })).toBeVisible();
});
