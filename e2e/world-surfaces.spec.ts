import { expect, test } from '@playwright/test';
import { openFromMenu, skipTitle } from './worldReady';

test('toggles individual world surfaces', async ({ page }) => {
  // Each surface toggle rebuilds the streamed procedural world synchronously.
  // SwiftShader can take well over a minute for the six rebuilds on CI hardware.
  test.setTimeout(300_000);
  // The Render ground/parks/water/roads/buildings/facades switches live in the
  // devMode-only Dev Tools panel (see src/game/devMode.ts), reached from the menu.
  await skipTitle(page);
  await page.goto('/?dev=1');
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await openFromMenu(page, 'Dev tools');
  for (const surface of ['ground', 'parks', 'water', 'roads', 'buildings', 'facades']) {
    const toggle = page.getByRole('switch', { name: `Render ${surface}` });
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await toggle.click({ force: true });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
  }
});
