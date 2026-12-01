import { defineConfig, devices } from '@playwright/test';

const port = process.env.NACKA_E2E_PORT ?? '7790';
const baseURL = `http://127.0.0.1:${port}`;
/**
 * Escape hatches for a sandbox that ships its own browser, in the same spirit as
 * NACKA_E2E_PORT above. Both are unset by default, so a normal `pnpm test:e2e` is exactly
 * what it was: Playwright's own Chromium, with only the swiftshader flags below.
 *
 * NACKA_E2E_CHROMIUM points at a browser binary already on the machine, for a container
 * that forbids `playwright install` or ships a revision this Playwright did not pin.
 * NACKA_E2E_CHROMIUM_ARGS appends space-separated Chromium flags — what a container with
 * an unusual network path needs to get the world's vector tiles at all, which is
 * otherwise indistinguishable from the app being broken (every spec fails on a world that
 * never loads). Deliberately not given a value here: which flags are appropriate is a
 * property of the machine, and belongs to whoever runs it.
 */
const browserPath = process.env.NACKA_E2E_CHROMIUM;
const extraArgs = process.env.NACKA_E2E_CHROMIUM_ARGS?.split(' ').filter(Boolean) ?? [];
const chromiumUse = {
  ...devices['Desktop Chrome'],
  launchOptions: {
    // Software WebGL so the Three.js canvas initializes in headless CI (slow but stable).
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...extraArgs],
    ...(browserPath ? { executablePath: browserPath } : {}),
  },
};

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  // Has to exceed WORLD_READY_TIMEOUT (e2e/worldReady.ts) plus whatever the spec does
  // afterwards: under swiftshader the first world build alone has been measured at over
  // two minutes on a modest machine, and a spec that times out mid-build reports the
  // machine rather than the code.
  timeout: 300_000,
  webServer: {
    command: `pnpm dev --host 127.0.0.1 --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    ignoreHTTPSErrors: true,
  },
  use: {
    baseURL,
    ignoreHTTPSErrors: true,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /(?:bus-line|camera-modes)\.spec\.ts/,
      use: chromiumUse,
    },
    {
      name: 'chromium-camera-modes',
      testMatch: /camera-modes\.spec\.ts/,
      use: chromiumUse,
    },
    {
      name: 'chromium-map-overlay',
      testMatch: /bus-line\.spec\.ts/,
      use: chromiumUse,
    },
  ],
});
