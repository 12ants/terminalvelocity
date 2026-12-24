import { expect, test, type Page } from '@playwright/test';
import { gotoWorldReady } from './worldReady';

/** The drawing buffer's height and the canvas's upscaling, which is the PS2 look as the
 * page actually draws it. */
const frame = (page: Page) => page.evaluate(() => {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement;
  return { height: canvas.height, imageRendering: canvas.style.imageRendering };
});

test('draws the PS2 look in 448 lines and keeps it there', async ({ page }) => {
  // Without the frame budget: its rescale re-sized the frame often enough under software
  // WebGL to hide a ratio that R3F threw away on the next Canvas render (the shadow toggle
  // that follows the first resize is one), and on a fast machine it never rescales at all.
  await page.addInitScript(() => {
    localStorage.setItem('terminalvelocity:render-options', JSON.stringify({ autoQuality: false }));
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await gotoWorldReady(page, '/');
  await expect.poll(() => frame(page)).toEqual({ height: 448, imageRendering: 'pixelated' });
  // Still there after the scene has had time to re-render a few times over.
  await page.waitForTimeout(2_000);
  expect(await frame(page)).toEqual({ height: 448, imageRendering: 'pixelated' });

  await page.keyboard.press('z');
  await page.getByRole('button', { name: 'World settings' }).click();
  const retro = page.getByRole('switch', { name: 'PS2 look' });
  await retro.click();
  await expect(retro).toHaveAttribute('aria-checked', 'false');
  // The device's own ratio (1 in headless Chromium) under the balanced tier's 1.5 cap.
  await expect.poll(() => frame(page)).toEqual({ height: 720, imageRendering: '' });
  await retro.click();
  await expect.poll(() => frame(page)).toEqual({ height: 448, imageRendering: 'pixelated' });

  // Turned upright, as a phone is: the ratio has to come from the new height, not from the
  // canvas's, which is still the old one when the window says it has been resized.
  await page.setViewportSize({ width: 600, height: 1100 });
  await expect.poll(() => frame(page)).toEqual({ height: 448, imageRendering: 'pixelated' });
});
