import { expect, test } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

/**
 * The switch over the name tags that hover above nearby places (HudPlaceTags). Which places
 * those are depends on the map and the view, so what is asserted is the tags being there or
 * not, never a name; choosing and placing them is unit tested (tests/game/placeTags.test.ts).
 */
test('toggles the nearby-information setting', async ({ page }) => {
  await gotoWorldReady(page);
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'World settings' }).click();
  const toggle = page.getByRole('switch', { name: 'Show nearby information' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.hud-place-tags')).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('.hud-place-tags')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});
