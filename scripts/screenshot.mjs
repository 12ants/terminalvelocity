// Headless screenshot of the running Terminal Velocity app.
// Uses Playwright's bundled Chromium with software WebGL (swiftshader) so the
// Three.js canvas renders without a GPU — matching the e2e config.
//
// Captures via the CDP `Page.captureScreenshot` command rather than
// `page.screenshot()` — the latter has been observed to hang indefinitely
// waiting on web font loads in some headless/CI environments; CDP's own
// screenshot command doesn't share that wait.
//
// Usage: node scripts/screenshot.mjs [outfile] [ms-to-wait]
//   outfile      default: screenshot-<timestamp>.png
//   ms-to-wait   default: 8000 (let the world stream in and the scene settle)
//
// Requires the dev server running: `pnpm dev` (http://127.0.0.1:3000).
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const url = process.env.TERMINALVELOCITY_URL ?? 'http://127.0.0.1:3000';
const out = process.argv[2] ?? `screenshot-${Date.now()}.png`;
const waitMs = Number(process.argv[3] ?? 8000);

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const res = await page.goto(url, { waitUntil: 'load', timeout: 30_000 }).catch(() => null);
  if (!res) {
    console.error(`Could not reach ${url}. Start the dev server first: pnpm dev`);
    process.exit(1);
  }
  await page.waitForTimeout(waitMs);
  const cdp = await page.context().newCDPSession(page);
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(out, Buffer.from(data, 'base64'));
  console.log(`Saved ${out}`);
} finally {
  await browser.close();
}
