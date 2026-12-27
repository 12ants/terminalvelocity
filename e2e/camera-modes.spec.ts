import { expect, test } from '@playwright/test';
import { gotoWorldReady, openSettings } from './worldReady';

test('switches among the three camera modes', async ({ page }) => {
  await gotoWorldReady(page);
  await openSettings(page, 'Camera');
  // The panel's own camera switch: the key legend's camera chip names the current mode too.
  const modes = page.getByRole('group', { name: 'Camera mode' });
  for (const camera of ['Cinematic', 'Freecam', 'Chase']) {
    const button = modes.getByRole('button', { name: camera });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
  }
});
