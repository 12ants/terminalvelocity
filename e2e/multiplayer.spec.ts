import { expect, test, type Browser, type Page } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { DEV_RELAY_PORT } from '../src/game/multiplayer/multiplayerConfig';
import { startRelay } from '../server/relay.mjs';
import { gotoWorldReady } from './worldReady';

/**
 * Two players in one room, in the real game: each page joins through a `?room=` link, the
 * relay passes their states on, and each sees the other in the menu and in the scene.
 * Every rule underneath is unit tested (tests/game/multiplayer/, tests/server/); this is
 * the check that the runtime's frame, the client and the relay are joined up.
 *
 * The relay is started here, on the port a page with no VITE_MULTIPLAYER_URL looks for, so
 * the spec fails if something else (a `pnpm mp:server` left running) already holds it.
 */
const ROOM = 'e2e-room';

async function openPlayer(browser: Browser, name: string, eastMeters: number): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 640, height: 400 } });
  const page = await context.newPage();
  // A saved resume puts the player on foot at the spot as soon as the world is up, with no
  // title screen and no opening ride, as combat.spec.ts does.
  const lng = START_LOCATION.lng + eastMeters / (111_320 * Math.cos(START_LOCATION.lat * Math.PI / 180));
  await page.addInitScript(({ place, name }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 13 }));
    localStorage.setItem('terminalvelocity.multiplayer.name', name);
  }, { place: { lng, lat: START_LOCATION.lat }, name });
  await gotoWorldReady(page, `/?dev=1&room=${ROOM}`, { start: false });
  return page;
}

async function roomPanel(page: Page) {
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('button', { name: /Multiplayer/ }).click();
  return page.getByRole('group', { name: 'Multiplayer' });
}

test('two players in one room see each other', async ({ browser }) => {
  test.setTimeout(600_000);
  const relay = await startRelay({ port: DEV_RELAY_PORT, host: '127.0.0.1' });
  try {
    const ada = await openPlayer(browser, 'Ada', 0);
    const bo = await openPlayer(browser, 'Bo', 6);
    await expect.poll(() => relay.roomSizes().get(ROOM), { timeout: 30_000 }).toBe(2);

    const panel = await roomPanel(bo);
    await expect(panel.getByText('Connected')).toBeVisible();
    await expect(panel.getByText('1 other player')).toBeVisible();
    await expect(panel.getByText('Ada', { exact: true })).toBeVisible();
    // The address bar keeps the room: it is the invite link.
    expect(new URL(bo.url()).searchParams.get('room')).toBe(ROOM);

    // Ada's state reached Bo's scene: her avatar stands where she does, about 6m west.
    const room = () => bo.evaluate(() => window.__TERMINALVELOCITY_MULTIPLAYER__!.get());
    await expect.poll(async () => (await room()).peers, { timeout: 60_000 })
      .toEqual([expect.objectContaining({ name: 'Ada', visible: true })]);
    const { self, peers: [seen] } = await room();
    // +x is east, and Ada stands 6m west of Bo.
    expect(Math.hypot(seen.x - (self.x - 6), seen.z - self.z)).toBeLessThan(3);

    await (await roomPanel(ada)).getByRole('button', { name: 'Leave room' }).click();
    await expect.poll(async () => (await room()).peers.length, { timeout: 30_000 }).toBe(0);
  } finally {
    await relay.close();
  }
});
