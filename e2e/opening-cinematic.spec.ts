import { expect, test, type Page } from '@playwright/test';

import { gotoWorldReady, leaveTitleForIntro } from './worldReady';

/**
 * The camera mode App has persisted, which is every mode the runtime announces through
 * onCameraMode. Written on a 400ms debounce (see App's settings effect), so polled.
 */
const savedCameraMode = (page: Page) => page.evaluate(() => {
  try {
    return (JSON.parse(localStorage.getItem('terminalvelocity:user-settings') ?? 'null') as { cameraMode?: string } | null)
      ?.cameraMode ?? null;
  } catch {
    return null;
  }
});

/**
 * The HUD boots hidden (zen mode), so the riding hint is read from its screen-reader form
 * rather than from the visible pill, and the mode from the shell's cinematic class and the
 * saved settings rather than from the control strip.
 */
const shell = (page: Page) => page.locator('main.terminalvelocity-shell');
const hint = (page: Page, text: string) => page.getByText(text, { exact: true });

async function expectHandedToChase(page: Page): Promise<void> {
  await expect(shell(page)).not.toHaveClass(/is-cinematic/, { timeout: 40_000 });
  await expect.poll(() => savedCameraMode(page), { timeout: 10_000 }).toBe('chase');
  // Awake in the seat, or already up (the rider gets up by themselves after the camera is
  // in), but never still asleep.
  await expect.poll(
    () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.seat ?? 'none'),
    { timeout: 40_000 },
  ).not.toBe('seated');
}

test('NEW GAME holds the film on the bus until WAKE UP is pressed, then the rider gets up by themselves', async ({ page }) => {
  test.setTimeout(600_000);
  // ?dev=1 for the bus-rider bridge, which reports the seat.
  await gotoWorldReady(page, '/?dev=1', { start: false });
  await leaveTitleForIntro(page);
  // The film: letterboxed, on the cinematic camera, with the WAKE UP prompt over it and
  // nothing else to press but the fullscreen symbol.
  await expect(page.locator('[data-testid="cinematic-letterbox"].is-opening')).toHaveCount(1, { timeout: 90_000 });
  await expect(hint(page, 'PRESS X TO START')).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'How to play' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /wake up/i })).toBeVisible({ timeout: 90_000 });
  // Asleep until it is pressed.
  expect(await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.seat)).toBe('seated');
  await page.getByRole('button', { name: /wake up/i }).click();
  await expect(page.getByRole('button', { name: /wake up/i })).toHaveCount(0);

  await expectHandedToChase(page);
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  // The camera is in and a beat later the rider stands up on their own, and the game is theirs.
  await expect.poll(
    () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.seat ?? 'none'),
    { timeout: 420_000, intervals: [1_000] },
  ).toBe('none');
  // The hand-over is done, and what it came to rest on is chase: behind the rider, looking down.
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.camera?.blend), { timeout: 60_000 }).toBeNull();
  const camera = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!.camera!);
  expect(camera.mode).toBe('chase');
  expect(Math.hypot(...camera.fromRider)).toBeLessThan(3);
  expect(camera.fromRider[2]).toBeLessThan(0);
  expect(camera.forward[1]).toBeLessThan(-0.2);

  // Once per opening: from here C cycles as it always has, chase on to cinematic.
  await page.keyboard.press('c');
  await expect.poll(() => savedCameraMode(page), { timeout: 10_000 }).toBe('cinematic');
});
