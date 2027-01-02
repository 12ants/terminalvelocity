import { expect, test } from '@playwright/test';
import { gotoWorldReady, openFromMenu, skipTitle } from './worldReady';

// Z, not H: App.tsx binds toggleAll to Z, and the in-game hint bar says "Z HIDE HUD".
// This spec asserted H, which nothing has handled for some time.
test('boots with the speed and clock; Z reveals and re-hides HUD regions', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await gotoWorldReady(page);
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await expect(page.getByLabel('Status')).toBeVisible();
  await expect(page.locator('.control-hint')).toHaveCount(0);
  await page.keyboard.press('z');
  await expect(page.locator('.control-hint')).toBeVisible();
  await page.keyboard.press('z');
  await expect(page.locator('.control-hint')).toHaveCount(0);
  await expect(page.getByLabel('Status')).toHaveCount(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('Escape closes the active overlay and restores focus', async ({ page }) => {
  await gotoWorldReady(page);
  await openFromMenu(page, 'Settings');
  await expect(page.getByRole('dialog', { name: 'World settings panel' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'World settings panel' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeFocused();
});

test('1024x768 keeps desktop actions reachable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await gotoWorldReady(page);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  const menu = page.getByRole('navigation', { name: 'Game menu' });
  await expect(menu.getByRole('button', { name: 'Dev tools' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test.describe('touch layouts', () => {
  test.use({ hasTouch: true, isMobile: true });

  for (const viewport of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 568, height: 320 },
  ]) {
    test(`${viewport.width}x${viewport.height} keeps touch actions reachable`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.route('https://**/*', (route) => {
        if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue();
        return route.abort();
      });
      await skipTitle(page);
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
      const controls = page.getByRole('region', { name: 'Touch controls' });
      await expect(controls).toBeVisible();
      await expect(page.getByRole('slider', { name: 'Movement joystick' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Boost' })).toBeVisible();
      // A thumb's worth of room between the stick and the buttons, however narrow the phone.
      const stick = (await page.getByRole('slider', { name: 'Movement joystick' }).boundingBox())!;
      const buttons = (await controls.locator('.touch-buttons').boundingBox())!;
      expect(stick.width).toBeGreaterThanOrEqual(136);
      expect(buttons.x - (stick.x + stick.width)).toBeGreaterThanOrEqual(16);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const buttonSizes = await controls.evaluate((element) =>
        [...element.querySelectorAll('button')].map((button) => {
          const rect = button.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        }),
      );
      for (const box of buttonSizes) {
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
    });
  }
});
