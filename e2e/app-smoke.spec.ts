import { expect, test } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

test('loads the Djurgården world and operates its HUD @lean', async ({ page }) => {
  await gotoWorldReady(page);
  await page.keyboard.press('z');
  await expect(page.getByRole('button', { name: 'Open map' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'World settings' })).toBeVisible();

  await page.getByRole('button', { name: 'World settings' }).click();
  await expect(page.getByText(/Live OpenStreetMap data via MapLibre vector tiles/)).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show nearby information' })).toBeVisible();
  // The settings panel's own camera switch: the key legend's camera chip names the mode
  // too, once it is freecam.
  const freecam = page.getByRole('group', { name: 'Camera mode' }).getByRole('button', { name: 'Freecam' });
  await freecam.click();
  await expect(freecam).toHaveAttribute('aria-pressed', 'true');
});
