import { expect, test } from '@playwright/test';
import { gotoWorldReady, openSettings } from './worldReady';

test('loads the Djurgården world and operates its HUD @lean', async ({ page }) => {
  await gotoWorldReady(page);
  await page.keyboard.press('z');
  await expect(page.getByRole('button', { name: 'Open map' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'World settings' })).toBeVisible();

  await openSettings(page, 'World');
  await expect(page.getByText(/Live OpenStreetMap data via MapLibre vector tiles/)).toBeVisible();
  const tabs = page.getByRole('group', { name: 'Settings sections' });
  await tabs.getByRole('button', { name: 'Screen' }).click();
  await expect(page.getByRole('switch', { name: 'Show nearby information' })).toBeVisible();
  await tabs.getByRole('button', { name: 'Camera' }).click();
  // The settings panel's own camera switch: the key legend's camera chip names the mode
  // too, once it is freecam.
  const freecam = page.getByRole('group', { name: 'Camera mode' }).getByRole('button', { name: 'Freecam' });
  await freecam.click();
  await expect(freecam).toHaveAttribute('aria-pressed', 'true');

  // A press on the view closes the panel; a drag of it, which looks around, does not.
  const panel = page.getByRole('dialog', { name: 'World settings panel' });
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(380, 400, { steps: 4 });
  await page.mouse.up();
  await expect(panel).toBeVisible();
  await page.mouse.click(300, 400);
  await expect(panel).toHaveCount(0);
});
