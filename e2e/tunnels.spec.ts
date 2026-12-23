import { expect, test, type Page } from '@playwright/test';

import { START_LOCATION } from '../src/game/config';
import { railHeadLift } from '../src/world/rails/railGeometry';
import { TUNNEL_DEPTH } from '../src/world/roads/roadElevationProfile';
import { gotoWorldReady } from './worldReady';

/** Tunnels are off by default. */
const WITH_TUNNELS = { revision: 10, world: { tunnels: true, roads: 'all' } };

/**
 * The real map's tunnels are built and stood in: a tube under the ground round the start,
 * a body asking from inside it stands on its road, and one asking from on top stands on
 * the ground over it. The drive through one is a physics test (tests/physics/
 * tunnelDriving.test.ts); this is the check that the shipped tiles produce tunnels at all,
 * and that the runtime's ground callback reads them.
 *
 * Resumed on foot at the start, as street-follow.spec.ts is, so no opening ride holds the
 * player for minutes of software-rendered wall clock.
 */
test('builds the tunnels round the start and stands a body in one on its road @lean', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place, options }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    localStorage.setItem('terminalvelocity:render-options', JSON.stringify(options));
  }, { place: { lng: START_LOCATION.lng, lat: START_LOCATION.lat }, options: WITH_TUNNELS });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const tubes = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__?.tubes() ?? []);
  await expect.poll(async () => (await tubes()).length, { timeout: 60_000 }).toBeGreaterThan(0);

  const [tube] = await tubes();
  expect(tube.terrain - tube.y).toBeGreaterThan(TUNNEL_DEPTH - 1);
  const inside = await page.evaluate(({ x, y, z }) => window.__TERMINALVELOCITY_TUNNELS__!.groundAt(x, z, y + 1), tube);
  expect(Math.abs(inside - tube.y)).toBeLessThan(0.5);
  const onTop = await page.evaluate(({ x, z }) => window.__TERMINALVELOCITY_TUNNELS__!.groundAt(x, z, Number.POSITIVE_INFINITY), tube);
  expect(Math.abs(onTop - tube.terrain)).toBeLessThan(0.5);

  // A walker stood in the tube stays on its road while the world restreams round it: it
  // was settled from above everything then, and lifted onto the hill over the tube.
  expect(await page.evaluate((t) => window.__TERMINALVELOCITY_TUNNELS__!.standIn(t.x, t.y, t.z, t.heading), tube)).toBe(true);
  const feet = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.ball.feetY ?? Number.NaN);
  expect(Math.abs((await feet()) - tube.y)).toBeLessThan(0.5);
  await page.waitForTimeout(12_000);
  expect(Math.abs((await feet()) - tube.y)).toBeLessThan(0.5);
});

/**
 * The rail lines on the shipped map are drawn as track round the player: the bed, and the
 * rails and sleepers the street layer lays round them. Resumed on foot beside the mainline
 * about 400 m from the start (found on the cached tiles: the open track nearest the start),
 * where a world built round the start alone drew the bed and none of the rails.
 *
 * Trains run on the lines the world built (game/vehicles/trainLayer.ts). One is followed by
 * who it is rather than looked for in sight: trains on a track come minutes apart, and the
 * check must not wait for one to pass.
 */
test('draws the rails and sleepers of the track the player stands by, and runs trains on it @lean', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place, options }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    localStorage.setItem('terminalvelocity:render-options', JSON.stringify(options));
  }, { place: { lng: 18.177676, lat: 59.305737 }, options: WITH_TUNNELS });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const track = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.track());
  await expect.poll(async () => (await track()).sleepers, { timeout: 60_000 }).toBeGreaterThan(0);
  const drawn = await track();
  expect(drawn.bed).toBeGreaterThan(0);
  expect(drawn.rails).toBeGreaterThan(0);
  expect(drawn.nearestRail).toBeLessThan(15);

  // Trains run on it: on the lines the world built, standing on their rail heads, and moving.
  const trains = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.trains());
  await expect.poll(async () => (await trains()).all, { timeout: 30_000 }).toBeGreaterThan(0);
  // Followed while moving: the trains keep the clock, so where the first one is depends on
  // how long the world took to come up, and it may be standing at a station then.
  let first: Awaited<ReturnType<typeof trains>>['first'] = null;
  await expect.poll(async () => {
    first = (await trains()).first;
    return first?.atStop;
  }, { timeout: 90_000 }).toBeNull();
  const before = first!;
  const under = await page.evaluate((car) => window.__TERMINALVELOCITY_TUNNELS__!.groundAt(car.x, car.z, car.y), before);
  expect(Math.abs(before.y - railHeadLift(before.kind) - under)).toBeLessThan(0.3);
  // Polled rather than read once after a fixed wait: the cars are placed once a frame, and
  // under software WebGL a single frame here can take longer than two seconds, which left the
  // car exactly where it was sampled. It may have braked into a station since, but it was
  // moving when sampled and a train never runs back, so once moved it stays moved.
  await expect.poll(async () => {
    const after = await page.evaluate((car) => window.__TERMINALVELOCITY_TUNNELS__!.trainCar(car.runId, car.train, car.car), before);
    return after ? Math.hypot(after.x - before.x, after.z - before.z) : -1;
  }, { timeout: 30_000 }).toBeGreaterThan(0.1);
});

/**
 * A train can be boarded where it stands at a station, and ridden. Resumed on foot by the
 * mainline, as above; the walker is stood beside whichever car of the network stands at a
 * station, and E pressed. A train waits 20 s at a stop, and under software WebGL a few frames
 * can pass before E lands, so a stop that ends first is tried again with the next train.
 */
async function boardAStandingTrain(page: Page): Promise<void> {
  const trains = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.trains());
  const mode = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const standing = (await trains()).standing;
    if (!standing) {
      await page.waitForTimeout(1_000);
      continue;
    }
    // Beside it, square to its side, facing it.
    const side = { x: Math.cos(standing.yaw), z: -Math.sin(standing.yaw) };
    const at = { x: standing.x + side.x * 2.6, z: standing.z + side.z * 2.6 };
    await page.evaluate(({ x, y, z, heading }) => window.__TERMINALVELOCITY_TUNNELS__!.standIn(x, y + 1.5, z, heading), {
      ...at, y: standing.y, heading: Math.atan2(-side.x, -side.z),
    });
    await page.waitForTimeout(500);
    await page.keyboard.press('e');
    try {
      await expect.poll(mode, { timeout: 4_000 }).toBe('train');
      return;
    } catch {
      // Gone before E landed: the next one.
    }
  }
  throw new Error('no train stood at a station long enough to board');
}

test('boards a train standing at a station, rides it, and stays aboard while it moves @lean', async ({ page }) => {
  test.setTimeout(360_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place, options }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    localStorage.setItem('terminalvelocity:render-options', JSON.stringify(options));
  }, { place: { lng: 18.177676, lat: 59.305737 }, options: WITH_TUNNELS });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  await boardAStandingTrain(page);
  const ridden = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.trains().ridden);
  const boarded = (await ridden())!;
  expect(boarded).not.toBeNull();
  // Solid: the cars round the rider have bodies to meet (trainBodies.ts).
  await expect.poll(() => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.trains().bodies), { timeout: 10_000 }).toBeGreaterThan(0);
  // Carried away from the station with it.
  await expect.poll(async () => {
    const now = await ridden();
    return now ? Math.hypot(now.x - boarded.x, now.z - boarded.z) : 0;
  }, { timeout: 90_000 }).toBeGreaterThan(30);
  // No getting off between stations.
  await page.keyboard.press('e');
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode)).toBe('train');
});

test('gets off a ridden train at its next station, beside it', async ({ page }) => {
  test.setTimeout(900_000);
  await page.setViewportSize({ width: 480, height: 360 });
  await page.addInitScript(({ place, options }) => {
    localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify({ place, timeOfDay: 12 }));
    localStorage.setItem('terminalvelocity:user-settings', JSON.stringify({ devMode: true }));
    localStorage.setItem('terminalvelocity:render-options', JSON.stringify(options));
  }, { place: { lng: 18.177676, lat: 59.305737 }, options: WITH_TUNNELS });
  await gotoWorldReady(page, '/?dev=1', { start: false });

  const ridden = () => page.evaluate(() => window.__TERMINALVELOCITY_TUNNELS__!.trains().ridden);
  const mode = () => page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__?.get()?.mode);
  // A ride whose track ends at a switch onto the other track sets its rider down there
  // (trainRide.ts): board again until one reaches another station.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    await boardAStandingTrain(page);
    const boardedAt = (await ridden())!.atStop;
    await expect.poll(async () => (await ridden())?.atStop ?? null, { timeout: 120_000 }).toBeNull();
    // At the next station, or set down where the track ran out.
    await expect.poll(async () => ((await mode()) !== 'train' ? 'off' : (await ridden())?.atStop ?? null), { timeout: 300_000 }).not.toBeNull();
    if ((await mode()) !== 'train') continue;
    const stoppedAt = (await ridden())!;
    expect(stoppedAt.atStop).not.toBe(boardedAt);
    await page.keyboard.press('e');
    await expect.poll(mode, { timeout: 5_000 }).toBe('foot');
    const person = await page.evaluate(() => window.__TERMINALVELOCITY_BUS_RIDER__!.get()!.person);
    expect(Math.hypot(person.x - stoppedAt.x, person.z - stoppedAt.z)).toBeLessThan(8);
    return;
  }
  throw new Error('no ride reached another station');
});
