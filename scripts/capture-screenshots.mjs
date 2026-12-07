// Captures the screenshots the README embeds, by actually playing the game.
//
// Uses Playwright's bundled Chromium with software WebGL (swiftshader) so the Three.js
// canvas renders without a GPU, matching the e2e config. Screenshots go through CDP's
// `Page.captureScreenshot` rather than `page.screenshot()` — the latter has been observed
// to hang indefinitely waiting on web font loads in some headless environments.
//
// Each shot gets its own browser session, deliberately. A single long session that walks
// the whole sequence is both slower to retry and far more fragile: a software-rendered
// page driven for several minutes has been observed to die part-way through on a modest
// machine, which then costs every shot rather than one. Separate sessions each pay for
// their own world load, but the tile cache is in-process only, so that cost is the same
// either way, and a failure is now isolated and re-runnable on its own.
//
// Requires the dev server: `pnpm dev` (http://127.0.0.1:3000).
//
// Usage:
//   node scripts/capture-screenshots.mjs [outputDir] [name...]
//   node scripts/capture-screenshots.mjs .                 # all four
//   node scripts/capture-screenshots.mjs . street loading   # just those
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';

const url = process.env.TERMINALVELOCITY_URL ?? 'http://127.0.0.1:3000';
const browserPath = process.env.TERMINALVELOCITY_E2E_CHROMIUM;
const extraArgs = process.env.TERMINALVELOCITY_E2E_CHROMIUM_ARGS?.split(' ').filter(Boolean) ?? [];
const [outputDir = '.', ...only] = process.argv.slice(2);

/**
 * One shot each. `curtain: true` means it is taken while the world is still loading;
 * everything else waits for the curtain to lift (which is also when the opening bus ride
 * has begun) and then plays from there.
 */
const SHOTS = [
  {
    name: 'loading',
    curtain: true,
    // Far enough in that the world request is under way and the bar has something to show.
    async run(page) {
      await page.waitForTimeout(2_500);
    },
  },
  {
    name: 'bus-ride',
    // Aboard, in the passenger seat, once the bus has some city in frame rather than the
    // terminus it started at.
    async run(page) {
      await page.waitForTimeout(14_000);
    },
  },
  {
    name: 'bus-street',
    // The same ride from outside. The ride starts in `cockpit`, and C walks the list
    // chase -> hood -> cockpit -> orbit -> top-down -> cinematic, so three presses lands
    // on the over-the-shoulder framing. The camera eases in, hence the wait.
    async run(page) {
      await page.waitForTimeout(9_000);
      for (let press = 0; press < 3; press += 1) await page.keyboard.press('c');
      await page.waitForTimeout(5_000);
    },
  },
  {
    name: 'city',
    // The world around the route, from the orbiting camera — one press from `cockpit`.
    // Elevated enough to show streets, landuse and rooftops together, and unlike
    // `top-down` (which drops the camera straight up, and lands inside the building the
    // bus happens to be passing) it always has somewhere to look.
    //
    // Deliberately not a shot of getting off the bus. That sequence runs on simulated
    // time (brake, door, scripted walk), and `dt` is clamped to 50ms — so on a machine
    // rendering at a few frames a second it takes many minutes of wall clock, which is
    // not something a capture script should sit and wait for.
    async run(page) {
      await page.waitForTimeout(11_000);
      await page.keyboard.press('c');
      // Long enough for the orbit to swing off the bus's own tail. Straight after the
      // press the camera is still behind the vehicle, where the roof fills a third of
      // the frame and the city behind it is a strip along the top.
      await page.waitForTimeout(20_000);
    },
  },
];

/** True once the loading curtain is gone, i.e. the player is aboard and playing. */
const playing = (page) => page.evaluate(() => !document.querySelector('.world-curtain'));

async function capture(shot) {
  const browser = await chromium.launch({
    ...(browserPath ? { executablePath: browserPath } : {}),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...extraArgs],
  });
  try {
    // 720p: plenty for the README, and small enough that a software-WebGL run fits
    // alongside a dev server on a modest machine.
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const response = await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
    if (!response) throw new Error(`could not reach ${url}; is the dev server running?`);

    if (!shot.curtain) {
      let ready = false;
      for (let waited = 0; waited < 180_000 && !ready; waited += 1_000) {
        ready = await playing(page);
        if (!ready) await page.waitForTimeout(1_000);
      }
      if (!ready) throw new Error('world never finished loading');
    }

    await shot.run(page);
    const cdp = await page.context().newCDPSession(page);
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    mkdirSync(outputDir, { recursive: true });
    const path = join(outputDir, `screenshot-${shot.name}.png`);
    writeFileSync(path, Buffer.from(data, 'base64'));
    console.log(`Saved ${path}`);
  } finally {
    await browser.close();
  }
}

const wanted = only.length ? SHOTS.filter((shot) => only.includes(shot.name)) : SHOTS;
if (!wanted.length) {
  console.error(`No such shot. Available: ${SHOTS.map((shot) => shot.name).join(', ')}`);
  process.exit(1);
}

let failed = 0;
for (const shot of wanted) {
  try {
    await capture(shot);
  } catch (error) {
    failed += 1;
    // Keep going: one lost shot should not cost the others, and each is re-runnable
    // on its own by name.
    console.error(`Failed ${shot.name}: ${error instanceof Error ? error.message : error}`);
  }
}
process.exit(failed ? 1 : 0);
