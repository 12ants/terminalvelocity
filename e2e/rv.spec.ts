import { expect, test, type Page } from '@playwright/test';
import { START_LOCATION } from '../src/game/config';
import { localToLngLat } from '../src/world/geo';
import { CAR } from '../src/game/gameplayConfig';

const snapshot = (page: Page) => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!);
const camper = async (page: Page) => (await snapshot(page)).vehicles!.find((vehicle) => vehicle.kind === 'rv')!;

/** Holds `key` until `done` says so. Under software WebGL a second of game time is many
 * of wall clock, so a walk is held until it has got somewhere rather than for a time. */
async function holdUntil(page: Page, key: string, done: () => Promise<boolean>, timeout = 120_000): Promise<void> {
  await page.keyboard.down(key);
  try {
    await expect.poll(done, { timeout, intervals: [100] }).toBe(true);
  } finally {
    await page.keyboard.up(key);
  }
}

/** The signed difference between two headings, in (-pi, pi]. */
const turnBetween = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

test('the RV is stepped into, lived in, climbed, driven and stepped out of', async ({ page }) => {
  // In, a meal, the locker, the roof, a drive, and out: each leg
  // is a wait on game time under software WebGL, like the gta vehicle specs' 480 s.
  test.setTimeout(900_000);
  await page.addInitScript((place) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
  }, { lng: START_LOCATION.lng, lat: START_LOCATION.lat });
  await page.goto('/?dev=1');
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: 240_000 });
  expect((await snapshot(page)).mode).toBe('foot');
  // Somewhere nine metres of coachwork lands clear of the street furniture: parked
  // with a lamp post inside its hull, the camper is levered over as the two are pushed
  // apart. The first place it comes to rest level is the one used.
  const spots = [{ x: 32, z: 32 }, { x: 32, z: 70 }, { x: 70, z: 32 }, { x: -10, z: 70 }, { x: 70, z: -10 }];
  let parkedLevel = false;
  for (const spot of spots) {
    await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), localToLngLat(START_LOCATION, spot));
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Spawn RV', exact: true }).click();
    await expect.poll(async () => (await snapshot(page)).vehicles?.some((vehicle) => vehicle.kind === 'rv'), { timeout: 30_000 }).toBe(true);
    // Three seconds of game time on its springs, which is long enough for a post to tip it.
    const since = (await snapshot(page)).simSeconds;
    await expect.poll(async () => (await snapshot(page)).simSeconds - since, { timeout: 180_000, intervals: [500] }).toBeGreaterThan(3);
    const settled = await camper(page);
    if (settled.upright! > 0.999 && settled.speed! < 0.05) { parkedLevel = true; break; }
    await page.keyboard.press('n');
    await page.getByRole('button', { name: 'Remove spawned vehicles' }).click();
    await expect.poll(async () => (await snapshot(page)).vehicles?.length, { timeout: 30_000 }).toBe(0);
  }
  expect(parkedLevel).toBe(true);
  await page.screenshot({ path: 'test-results/rv-spawned.png' });

  // To the side door. The map teleport sets the walker down beside the point it is given
  // (as it does beside a car), which this undoes, as the gta vehicle specs do.
  const before = await snapshot(page);
  const [doorX, , doorZ] = (await camper(page)).camper!.door;
  const beside = localToLngLat(START_LOCATION, {
    x: doorX + Math.cos(before.person.heading) * CAR.alightSideOffset,
    z: doorZ - Math.sin(before.person.heading) * CAR.alightSideOffset,
  });
  await page.evaluate(({ lng, lat }) => window.__TERMINALVELOCITY_BUS_RIDER__!.teleport(lng, lat), beside);

  // In through the door, which opens for it and shuts behind.
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).cabin?.phase, { timeout: 30_000 }).toBe('steppingIn');
  await expect.poll(async () => (await camper(page)).camper!.entryDoor, { timeout: 90_000 }).toBeGreaterThan(0.6);
  await page.screenshot({ path: 'test-results/rv-door-open.png' });
  await expect.poll(async () => (await snapshot(page)).cabin?.phase, { timeout: 120_000 }).toBe('walking');
  expect((await snapshot(page)).mode).toBe('vehicle');
  expect((await snapshot(page)).cabin!.local[1]).toBeCloseTo(0, 2);
  await expect.poll(async () => (await camper(page)).camper!.entryDoor, { timeout: 90_000 }).toBeLessThan(0.05);
  await page.screenshot({ path: 'test-results/rv-inside.png' });

  // The set is on. Down the aisle to the stove, a meal, and what is in the locker.
  expect((await camper(page)).camper!.television).toBe(true);
  const heading = async () => (await snapshot(page)).cabin!.heading;
  const action = async () => (await snapshot(page)).cabin!.action;
  const face = (way: number) => holdUntil(page, 'a', async () => Math.abs(turnBetween(await heading(), way)) < 0.25);
  await face(Math.PI);
  await holdUntil(page, 'w', async () => (await snapshot(page)).cabin!.local[2] < 0.1);
  await face(-Math.PI / 2);
  await holdUntil(page, 'w', async () => (await action()) === 'cook');
  await page.keyboard.press('e');
  await expect(page.getByRole('dialog', { name: 'Stove' })).toBeVisible();
  await page.getByRole('button', { name: 'Cook GRILLED MEAT' }).click();
  await expect(page.getByText('MEAT 1/1')).toBeVisible();
  await page.screenshot({ path: 'test-results/rv-cooking.png' });
  // Walking away puts it away.
  await face(Math.PI);
  await holdUntil(page, 'w', async () => (await snapshot(page)).cabin!.local[2] < -2.1);
  await expect(page.getByRole('dialog', { name: 'Stove' })).toHaveCount(0);
  await face(Math.PI / 2);
  await holdUntil(page, 'w', async () => (await action()) === 'storage');
  await page.keyboard.press('e');
  await expect(page.getByRole('dialog', { name: 'Locker' })).toBeVisible();
  await page.getByRole('button', { name: /^Take SCRAP/ }).click();
  await expect(page.getByRole('button', { name: /^Store SCRAP/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/rv-locker.png' });
  await page.keyboard.press('Escape');

  // Up through the hatch, a look round, and back down.
  await face(-Math.PI / 2);
  await holdUntil(page, 'w', async () => (await action()) === 'climbUp');
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).cabin!.onRoof && (await snapshot(page)).cabin!.phase === 'walking', { timeout: 120_000 }).toBe(true);
  expect((await snapshot(page)).cabin!.local[1]).toBeGreaterThan(2);
  expect((await camper(page)).camper!.hatch).toBeGreaterThan(0.9);
  await page.screenshot({ path: 'test-results/rv-roof.png' });
  expect(await action()).toBe('climbDown');
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).cabin!.phase === 'walking' && !(await snapshot(page)).cabin!.onRoof, { timeout: 120_000 }).toBe(true);

  // Up to the front, between the seats, and into the driver's.
  await face(Math.PI / 2);
  await holdUntil(page, 'w', async () => (await snapshot(page)).cabin!.local[0] > -0.05);
  // Leaning away from the side door, whose bay a walk that drifted right would end up in.
  await holdUntil(page, 'a', async () => { const off = turnBetween(await heading(), 0); return off > 0 && off < 0.25; });
  await holdUntil(page, 'w', async () => (await action()) === 'sit');
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).interaction?.phase, { timeout: 120_000 }).toBe('entering');
  await page.screenshot({ path: 'test-results/rv-sitting-down.png' });
  await expect.poll(async () => (await snapshot(page)).interaction?.phase, { timeout: 120_000 }).toBe('driving');
  await page.screenshot({ path: 'test-results/rv-driver.png' });

  // Drive it. E while it rolls is refused: nobody would be left at the wheel.
  const parked = (await camper(page)).position;
  const moved = async () => {
    const now = (await camper(page)).position;
    return Math.hypot(now[0] - parked[0], now[2] - parked[2]);
  };
  await page.keyboard.down('w');
  await expect.poll(moved, { timeout: 120_000, intervals: [100] }).toBeGreaterThan(4);
  expect((await camper(page)).speed!).toBeGreaterThan(1);
  await page.keyboard.press('e');
  // Given game time to have acted on it, were it going to.
  const pressed = (await snapshot(page)).simSeconds;
  await expect.poll(async () => (await snapshot(page)).simSeconds - pressed, { timeout: 120_000, intervals: [200] }).toBeGreaterThan(0.5);
  await page.keyboard.up('w');
  expect((await snapshot(page)).interaction?.phase).toBe('driving');
  await page.screenshot({ path: 'test-results/rv-driving.png' });

  // Braked to a stand, E gets up into the cabin again rather than out onto the road.
  await holdUntil(page, ' ', async () => (await camper(page)).speed! < 0.1, 180_000);
  expect((await camper(page)).upright!).toBeGreaterThan(0.99);
  await page.keyboard.press('e');
  await expect.poll(async () => {
    const state = await snapshot(page);
    return state.interaction === null && state.cabin?.phase === 'walking';
  }, { timeout: 120_000 }).toBe(true);
  expect((await snapshot(page)).mode).toBe('vehicle');

  // Back between the seats, across to the door and out, onto the ground, on foot.
  await face(Math.PI);
  await holdUntil(page, 'w', async () => (await snapshot(page)).cabin!.local[2] < 2.2);
  await face(-Math.PI / 2);
  await holdUntil(page, 'w', async () => (await action()) === 'exit');
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).mode, { timeout: 120_000 }).toBe('foot');
  const after = await snapshot(page);
  expect(after.cabin).toBeNull();
  const [outX, , outZ] = (await camper(page)).camper!.door;
  expect(Math.hypot(after.person.x - outX, after.person.z - outZ)).toBeLessThan(0.5);
  await expect.poll(async () => (await camper(page)).camper!.entryDoor, { timeout: 90_000 }).toBeLessThan(0.05);
  await page.screenshot({ path: 'test-results/rv-out.png' });
});
