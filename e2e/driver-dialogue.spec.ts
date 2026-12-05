import { expect, test, type Page } from '@playwright/test';

import { busLocal, BUS_HALF_WIDTH, expectSetDownOutsideTheBus } from './busSetDown';
import { gotoWorldReady } from './worldReady';

const TALK = 'E · TALK TO DRIVER';
/** The driver's lines as the brief wrote them, in order. */
const LINES = [
  'hey kid,',
  'this is the last bus.',
  'this is a sketchy neighborhood.',
  'are you sure you want to get off here?',
];

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
const dialogue = (page: Page) => page.getByRole('dialog', { name: 'Driver' });

/**
 * Waits for `seconds` of the game's own time. Under software WebGL a frame comes once or
 * twice a second and each runs at most eight fixed ticks, so the game runs several times
 * slower than the wall clock, and by how much depends on the machine.
 */
async function waitSimulated(page: Page, seconds: number): Promise<void> {
  const start = (await snapshot(page)).simSeconds;
  await expect.poll(async () => (await snapshot(page)).simSeconds - start, { timeout: 120_000 })
    .toBeGreaterThan(seconds);
}

/** Aboard a driving bus, with the rider walked up the aisle until the prompt is up. */
async function walkUpToTheDriver(page: Page): Promise<void> {
  await gotoWorldReady(page, '/?dev=1');

  // The opening ride is usually already under way; the debug board only starts a bus when
  // none is out, so calling it while aboard can never board twice.
  await expect.poll(async () => page.evaluate(() => {
    const bridge = window.__TERMINALVELOCITY_BUS_RIDER__;
    const state = bridge?.get();
    if (state?.mode === 'bus' && state.phase === 'driving') return true;
    if (state?.phase === 'hidden') bridge?.board();
    return false;
  }), { timeout: 60_000 }).toBe(true);
  // Straight up out of the opening's seat: this spec is about the driver, not getting up
  // (bus-interior-walk.spec.ts presses GET UP), which takes minutes under software WebGL.
  await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.standUp());
  await expect(page.getByText(TALK, { exact: true })).toHaveCount(0);

  // Held straight ahead from the boarding seat, W walks the rider to the head of the
  // aisle against the cab.
  await page.keyboard.down('w');
  try {
    await expect(page.getByText(TALK, { exact: true })).toBeAttached({ timeout: 120_000 });
  } finally {
    await page.keyboard.up('w');
  }
  const there = await snapshot(page);
  expect(there.mode).toBe('bus');
  expect(there.phase).toBe('driving');
  // At the front of the saloon, and still on the aisle side of the cab's back wall.
  expect(there.riderLocal.z).toBeGreaterThan(2.5);
  expect(there.riderLocal.z).toBeLessThan(3.9);
}

async function openTheQuestion(page: Page): Promise<void> {
  await page.keyboard.press('e');
  await expect(dialogue(page)).toBeVisible();
  await expect(dialogue(page).locator('.driver-dialogue-lines p')).toHaveText(LINES);
  await expect(dialogue(page).getByRole('button', { name: 'yes' })).toBeFocused();
}

test('yes: the driver says ok, and the bus lets the rider off', async ({ page }) => {
  test.setTimeout(480_000);
  await walkUpToTheDriver(page);
  await openTheQuestion(page);

  await page.keyboard.press('y');
  await expect(dialogue(page).getByText('ok', { exact: true })).toBeVisible();

  // Pulling in where it can stop, then the door, then the walk off: on foot at the end.
  await expect.poll(async () => (await snapshot(page)).phase, { timeout: 120_000 }).not.toBe('driving');
  await expect(dialogue(page)).toHaveCount(0);
  await expect.poll(async () => (await snapshot(page)).mode, { timeout: 180_000 }).toBe('foot');
  const setDown = await expectSetDownOutsideTheBus(page);

  // And free to walk away from it: W moves the pill in the street, away from the door.
  await page.keyboard.down('w');
  try {
    await waitSimulated(page, 1);
  } finally {
    await page.keyboard.up('w');
  }
  const walked = await snapshot(page);
  expect(walked.mode).toBe('foot');
  expect(walked.insideBus).toBe(false);
  expect(Math.hypot(walked.person.x - setDown.person.x, walked.person.z - setDown.person.z)).toBeGreaterThan(1.5);
  // Measured against where the bus stood when it let the rider down; it may be pulling away.
  expect(busLocal({ ...walked, bus: setDown.bus }).x).toBeLessThan(-BUS_HALF_WIDTH);
});

test('no: the driver says ok and drives on; asked again, B still gets off', async ({ page }) => {
  test.setTimeout(480_000);
  await walkUpToTheDriver(page);
  await openTheQuestion(page);

  // The rider stands still to listen. S would walk them back down the aisle, away from
  // the cab wall W has them pressed against, so it is the key that proves it.
  const listening = await snapshot(page);
  await page.keyboard.down('s');
  try {
    await waitSimulated(page, 1.5);
  } finally {
    await page.keyboard.up('s');
  }
  const after = await snapshot(page);
  expect(Math.hypot(after.riderLocal.x - listening.riderLocal.x, after.riderLocal.z - listening.riderLocal.z)).toBeLessThan(1e-6);
  expect(after.phase).toBe('driving');

  await page.keyboard.press('n');
  await expect(dialogue(page).getByText('ok', { exact: true })).toBeVisible();
  // E moves on from "ok", and must not reach the runtime as well, which would ask again.
  await page.keyboard.press('e');
  await expect(dialogue(page)).toHaveCount(0);

  await waitSimulated(page, 3);
  const riding = await snapshot(page);
  expect(riding.mode).toBe('bus');
  expect(riding.phase).toBe('driving');
  await expect(dialogue(page)).toHaveCount(0);
  await expect(page.getByText(TALK, { exact: true })).toBeAttached();

  // Asked again, B gets off as it always does, and the bus pulling in ends the question.
  await openTheQuestion(page);
  await page.keyboard.press('b');
  await expect(dialogue(page)).toHaveCount(0, { timeout: 60_000 });
  await expect.poll(async () => (await snapshot(page)).mode, { timeout: 180_000 }).toBe('foot');
  await expectSetDownOutsideTheBus(page);
});
