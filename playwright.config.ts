import { defineConfig, devices } from '@playwright/test';

const port = process.env.NACKA_E2E_PORT ?? '7790';
const baseURL = `http://127.0.0.1:${port}`;
/** Set by the Checkly CLI when it runs a Playwright Check Suite. Everything below that
 * reads it is monitoring-only: local runs and CI keep the settings they had. */
const isCheckly = !!process.env.CHECKLY;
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
/** The deployed game, for monitoring. Checkly's runner does not let Playwright reach a
 * webServer on its loopback (the server starts, then the probe times out), and the smoke
 * spec only visits '/', which this deployment serves. PUBLIC_MONITOR_URL overrides it for
 * a preview deployment. */
const monitorURL = process.env.PUBLIC_MONITOR_URL ?? 'https://terminal-velocity.12ants.workers.dev';

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  // Checkly's Playwright Check Suites retry a failing run twice before alerting. Local runs
  // keep no retries, so a flake is seen while working rather than silently absorbed.
  retries: isCheckly ? 2 : 0,
  // Has to exceed WORLD_READY_TIMEOUT (e2e/worldReady.ts) plus whatever the spec does
  // afterwards: under swiftshader the first world build alone has been measured at over
  // two minutes on a modest machine, and a spec that times out mid-build reports the
  // machine rather than the code.
  timeout: 300_000,
  // Checkly runs against the deployment instead: its runner starts a local webServer but
  // cannot reach it, and the one page this monitor visits is served there.
  webServer: isCheckly
    ? undefined
    : {
        // `npx vite`, not a package script: one launcher regardless of how the checkout
        // was installed, and it resolves the vite that is already there.
        command: `npx vite --host 127.0.0.1 --port ${port}`,
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
        ignoreHTTPSErrors: true,
        // Playwright swallows a server's stdout by default, which leaves a failed start
        // reported only as "Timed out waiting for webServer".
        stdout: 'pipe',
      },
  use: {
    baseURL: isCheckly ? monitorURL : baseURL,
    ignoreHTTPSErrors: true,
    // Checkly keeps a trace for every run, so a failed monitor can be inspected without
    // reproducing it; locally a trace is only worth keeping once a test has failed.
    trace: isCheckly ? 'on' : 'on-first-retry',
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
    {
      // The one flow Checkly monitors (checkly.config.ts): the world loads, the HUD is
      // there, and the settings panel opens. Its own project so the other specs keep
      // their selection, and its own longer timeout: a first world build in Checkly's
      // Chromium is slower than the 300 s the local suite allows for one spec.
      name: 'checkly',
      testMatch: /app-smoke\.spec\.ts/,
      timeout: 420_000,
      use: chromiumUse,
    },
  ],
});
