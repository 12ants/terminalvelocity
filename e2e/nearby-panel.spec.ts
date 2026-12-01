import { expect, test } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

/**
 * The boxed "What is nearby" panel this spec used to drive no longer exists: it was
 * replaced by `HudAnnounce`, centred transient text that fades on its own. What survived
 * that change is the setting feeding it, so that is what is asserted here. The
 * announcement itself is deliberately not asserted — it is transient by design, and a
 * spec that races a fade fails for the wrong reason.
 */
test('toggles the nearby-information setting', async ({ page }) => {
  await gotoWorldReady(page);
  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'World settings' }).click();
  const toggle = page.getByRole('switch', { name: 'Show nearby information' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
});
