// Headless screenshot of the running Terminal Velocity app.
// Uses Playwright's Chromium (or TERMINALVELOCITY_E2E_CHROMIUM) with software WebGL
// (swiftshader) so the Three.js canvas renders without a GPU, matching playwright.config.ts.
//
// Captures via CDP `Page.captureScreenshot` rather than `page.screenshot()` because the
// latter can hang waiting on web font loads in headless environments.
//
// Usage:
//   node scripts/screenshot.mjs [outfile] [ms-to-wait] [options]
//   pnpm screenshot out.png --place nacka --hour 14 --no-retro --hide-hud
//
// Requires the dev server running: `pnpm dev` (http://127.0.0.1:3000).
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { chromium } from '@playwright/test';

const PLACES = {
  nacka: { lng: 18.176857, lat: 59.309383 },
  sickla: { lng: 18.1268, lat: 59.3062 },
  'gamla-stan': { lng: 18.0717, lat: 59.3257 },
  'sergels-torg': { lng: 18.064672, lat: 59.332438 },
  djurgarden: { lng: 18.1356, lat: 59.3266 },
};

const USAGE = `Usage: node scripts/screenshot.mjs [outfile] [ms-to-wait] [options]

Options:
  -o, --out <file>              Output PNG path (default: screenshot-<timestamp>.png)
  --url <url>                   App URL (default: TERMINALVELOCITY_URL or http://127.0.0.1:3000)
  --wait <ms>                   Settle time after world is ready (default: 3000, or positional arg)
  --timeout <ms>                Max wait for loading curtain to clear (default: 180000)
  --no-wait-curtain             Do not wait for .world-curtain to disappear
  --place <name|lng,lat>        Skip title screen and load at: ${Object.keys(PLACES).join(', ')}, or lng,lat
  --hour <0..24>                Time of day in hours (e.g. 14, 19.5, 23.5; implies --place nacka)
  --vehicle <kind>              Resume inside a vehicle (e.g. sedan)
  --quality <tier>              Render quality: performance | balanced | high
  --retro / --no-retro          Toggle PS2 retro look (448p + 5-bit Bayer dither)
  --hills <number>              Terrain elevation scale (0 = flat, 1 = real)
  --camera-presses <n>          Press 'c' n times after load to cycle camera mode
  --hide-hud                    Press 'z' to hide HUD overlays before capture
  --width <px>                  Viewport width (default: 1280)
  --height <px>                 Viewport height (default: 720)
  -h, --help                    Show this help
`;

function parseArgs(argv) {
  const opts = {
    url: process.env.TERMINALVELOCITY_URL ?? 'http://127.0.0.1:3000',
    out: null,
    waitMs: null,
    timeoutMs: 180_000,
    waitCurtain: true,
    place: null,
    hour: null,
    vehicle: null,
    quality: null,
    retro: null,
    hills: null,
    cameraPresses: 0,
    hideHud: false,
    width: 1280,
    height: 720,
    help: false,
  };
  const positional = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${arg}`);
      return argv[++i];
    };
    if (arg === '-h' || arg === '--help') opts.help = true;
    else if (arg === '-o' || arg === '--out') opts.out = next();
    else if (arg === '--url') opts.url = next();
    else if (arg === '--wait') opts.waitMs = Number(next());
    else if (arg === '--timeout') opts.timeoutMs = Number(next());
    else if (arg === '--no-wait-curtain') opts.waitCurtain = false;
    else if (arg === '--place') opts.place = next();
    else if (arg === '--hour') opts.hour = Number(next());
    else if (arg === '--vehicle') opts.vehicle = next();
    else if (arg === '--quality') opts.quality = next();
    else if (arg === '--retro') opts.retro = true;
    else if (arg === '--no-retro') opts.retro = false;
    else if (arg === '--hills') opts.hills = Number(next());
    else if (arg === '--camera-presses') opts.cameraPresses = Number(next());
    else if (arg === '--hide-hud') opts.hideHud = true;
    else if (arg === '--width') opts.width = Number(next());
    else if (arg === '--height') opts.height = Number(next());
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (!opts.out) opts.out = positional[0] ?? `screenshot-${Date.now()}.png`;
  if (opts.waitMs === null) opts.waitMs = positional[1] !== undefined ? Number(positional[1]) : 3_000;
  return opts;
}

function resolvePlace(spec) {
  if (!spec) return null;
  const key = spec.toLowerCase();
  if (Object.hasOwn(PLACES, key)) return PLACES[key];
  const parts = spec.split(',').map((s) => Number(s.trim()));
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return { lng: parts[0], lat: parts[1] };
  }
  throw new Error(`Invalid --place "${spec}". Use one of ${Object.keys(PLACES).join(', ')} or "lng,lat".`);
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  console.log(USAGE);
  process.exit(0);
}

const place = resolvePlace(opts.place) ?? (opts.hour !== null || opts.vehicle ? PLACES.nacka : null);
const renderPatch = {};
if (opts.quality !== null) renderPatch.quality = opts.quality;
if (opts.retro !== null) renderPatch.retro = opts.retro;
if (opts.hills !== null) renderPatch.terrain = { elevation: opts.hills };
const hasRenderPatch = Object.keys(renderPatch).length > 0;

const browserPath = process.env.TERMINALVELOCITY_E2E_CHROMIUM;
const extraArgs = process.env.TERMINALVELOCITY_E2E_CHROMIUM_ARGS?.split(' ').filter(Boolean) ?? [];

const browser = await chromium.launch({
  ...(browserPath ? { executablePath: browserPath } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...extraArgs],
});

try {
  const page = await browser.newPage({ viewport: { width: opts.width, height: opts.height } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  if (place || hasRenderPatch) {
    await page.addInitScript(({ resumePlace, hour, vehicle, patch }) => {
      if (resumePlace) {
        const payload = { place: resumePlace, timeOfDay: hour ?? 14 };
        if (vehicle) payload.vehicle = vehicle;
        localStorage.setItem('terminalvelocity.resume.v1', JSON.stringify(payload));
      }
      if (patch) {
        localStorage.setItem('terminalvelocity:render-options', JSON.stringify({ revision: 5, ...patch }));
      }
    }, {
      resumePlace: place,
      hour: opts.hour,
      vehicle: opts.vehicle,
      patch: hasRenderPatch ? renderPatch : null,
    });
  }

  const res = await page.goto(opts.url, { waitUntil: 'load', timeout: 60_000 }).catch(() => null);
  if (!res) {
    console.error(`Could not reach ${opts.url}. Start the dev server first: pnpm dev`);
    process.exit(1);
  }

  if (opts.waitCurtain) {
    const started = Date.now();
    let ready = false;
    while (Date.now() - started < opts.timeoutMs) {
      ready = await page.evaluate(() => !document.querySelector('.world-curtain'));
      if (ready) break;
      await page.waitForTimeout(500);
    }
    if (!ready) {
      console.error(`Timed out after ${opts.timeoutMs}ms waiting for .world-curtain to clear`);
      process.exit(1);
    }
  }

  for (let i = 0; i < opts.cameraPresses; i += 1) {
    await page.keyboard.press('c');
    await page.waitForTimeout(200);
  }
  if (opts.hideHud) {
    await page.keyboard.press('z');
  }
  if (opts.waitMs > 0) {
    await page.waitForTimeout(opts.waitMs);
  }
  // Let two animation frames paint after settling so the captured frame is up to date.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(opts.out), { recursive: true });
  writeFileSync(opts.out, Buffer.from(data, 'base64'));
  console.log(`Saved ${opts.out} (${opts.width}x${opts.height})`);
  if (errors.length) {
    console.warn(`Captured with ${errors.length} page error(s):\n  ${errors.slice(0, 5).join('\n  ')}`);
  }
} finally {
  await browser.close();
}
