import { expect, type Page } from '@playwright/test';

/** Skips the title screen, which has no menu, the way a loaded save does: call before goto. */
export async function skipTitle(page: Page, place = { lng: 18.0715, lat: 59.3145 }): Promise<void> {
  await page.addInitScript((saved) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place: saved, timeOfDay: 12 }));
  }, place);
}

/** Presses one of the buttons under the menu button. */
export async function openFromMenu(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('navigation', { name: 'Game menu' }).getByRole('button', { name }).click();
}

/** Opens the settings from the game menu, at one of their tabs. */
export async function openSettings(page: Page, tab: 'Game' | 'Screen' | 'Camera' | 'Graphics' | 'Look' | 'World'): Promise<void> {
  await openFromMenu(page, 'Settings');
  await page.getByRole('group', { name: 'Settings sections' }).getByRole('button', { name: tab }).click();
}

/**
 * How long the first world build is allowed to take before a spec gives up.
 *
 * Deliberately enormous. Every spec runs against software WebGL (swiftshader) with one
 * worker, and the opening build on a modest machine has been measured at well over two
 * minutes. A spec that waits four minutes and passes is worth far more than one that
 * fails in thirty seconds and tells you about the machine rather than the code.
 */
export const WORLD_READY_TIMEOUT = 240_000;

/**
 * Navigates and waits until the world is actually playable.
 *
 * The loading curtain (`.world-curtain`, rendered by `WorldLoading` for as long as the
 * runtime's status phase is not `ready`) is a full-screen element that intercepts
 * pointer events. Clicking before it goes away is what made four of these specs fail on
 * a slow machine, and the workaround that had grown up around it — dispatching the click
 * from inside `evaluate`, or passing `force: true` — passed the click through the
 * curtain rather than waiting for the state the spec actually meant to test.
 *
 * Waiting on the curtain being detached is also more honest than waiting on the canvas:
 * the canvas exists from the first frame, long before there is a world in it.
 */
export async function gotoWorldReady(page: Page, path = '/', { start = true }: { start?: boolean } = {}): Promise<void> {
  await page.goto(path);
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
  if (start) await startFromOpening(page);
}

/** How long the opening ride is given to board once the world is up. Its route is
 * resolved over its own corridor fetch, which can finish after the curtain lifts. */
const OPENING_BOARD_TIMEOUT = 60_000;

/** How long the film is given to hand over once WAKE UP is pressed: the release lands on the
 * frame after, which under software WebGL has been measured at 7.7s (on 2026-11-01). */
const WAKE_RELEASE_TIMEOUT = 40_000;

/**
 * Past the title screen to the bus intro: NEW GAME, which is the only way the intro plays, and
 * which boards its bus in the world behind the title, with no curtain once it is aboard.
 * A fresh browser context has no progress for it to erase. A no-op once the title is gone,
 * as it is for a load's resume.
 */
export async function leaveTitleForIntro(page: Page): Promise<void> {
  const title = page.getByRole('navigation', { name: 'Title' });
  if (!(await title.count())) return;
  await title.getByRole('button', { name: 'New game' }).click();
  // Who to be: the character it offers is as good as any.
  const characters = page.getByRole('navigation', { name: 'Choose your character' });
  await characters.getByRole('button', { name: 'Start game' }).click();
  await expect(characters).toHaveCount(0);
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
}

/**
 * NEW GAME, then through the opening film, which holds the camera and swallows every game
 * key but X until WAKE UP is pressed (openingCinematic.ts), so a spec that presses Z or E
 * afterwards gets the game it meant to test. The letterbox is open from the
 * hold until some twelve seconds after it ends, too long to miss between polls as the hold
 * itself might be; the mood lifts with the release. A session whose opening never boards
 * has no film to wait for.
 */
export async function startFromOpening(page: Page): Promise<void> {
  await leaveTitleForIntro(page);
  const film = page.locator('[data-testid="cinematic-letterbox"].is-opening');
  try {
    await film.waitFor({ state: 'attached', timeout: OPENING_BOARD_TIMEOUT });
  } catch {
    return;
  }
  // The prompt comes up a few seconds into the film; X does the same without waiting for it.
  await page.getByRole('button', { name: /wake up/i }).click({ timeout: OPENING_BOARD_TIMEOUT });
  await expect(page.getByTestId('opening-mood')).toHaveClass(/is-lifted/, { timeout: WAKE_RELEASE_TIMEOUT });
}
