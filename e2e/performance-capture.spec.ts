import { expect, test, type Page } from '@playwright/test';
import { WORLD_READY_TIMEOUT } from './worldReady';

/**
 * The contract the capture harness depends on, checked in a real browser.
 *
 * `scripts/perf-baseline.mjs` drives the app entirely through `window.__TERMINALVELOCITY_PERFORMANCE__`,
 * so every field it reads is asserted here — a rename inside the runtime that left the
 * unit tests green would otherwise surface only as an empty JSON report at the end of a
 * thirty-second measurement run.
 *
 * Deliberately short: it waits for the first sample rather than for a duration, because
 * what is under test is the shape of the data and not its values, and numbers measured
 * under swiftshader say nothing about a real GPU.
 *
 * Waiting on the sample rather than on a clock is not fussiness. A fixed two-second window
 * fails here: the first measured baseline put p50 frame time between 0.5 and 5 seconds
 * under this same renderer, so two seconds is regularly zero frames.
 */
const FIRST_SAMPLE_TIMEOUT = 120_000;

async function gotoCaptureReady(page: Page): Promise<void> {
  await page.goto('/?perfCapture=1');
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForFunction(() => Boolean(window.__TERMINALVELOCITY_PERFORMANCE__), undefined, {
    timeout: WORLD_READY_TIMEOUT,
  });
  await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.ready);
  await expect(page.locator('.world-curtain')).toHaveCount(0, { timeout: WORLD_READY_TIMEOUT });
}

test('exposes the opt-in performance bridge and its capture schema @lean', async ({ page }) => {
  // Where the world's map data was read from: the shipped area, the shipped tiles, or the
  // network. The tile source counts only the network and its own cache, not a shipped
  // tile read once, and none of them when the shipped area answers, so a start served
  // from the game's own files leaves every counter at zero, and rightly.
  const worldData: string[] = [];
  page.on('response', (response) => {
    if (response.ok() && /\/worldcache\/(areas\/[^/]+\.json|tiles\/\d+\/)|openfreemap/.test(response.url())) worldData.push(response.url());
  });
  await gotoCaptureReady(page);

  expect(await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.schemaVersion)).toBe(1);

  await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.start());
  // A rendered frame populates the sample set and the renderer/build counters together,
  // so this one condition gates every assertion below.
  await page.waitForFunction(async () => {
    const snapshot = await window.__TERMINALVELOCITY_PERFORMANCE__?.snapshot();
    return Boolean(snapshot?.frame.samples.length && snapshot.renderer && snapshot.build);
  }, undefined, { timeout: FIRST_SAMPLE_TIMEOUT, polling: 500 });
  const capture = await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.stop());
  expect(capture).toBeTruthy();
  if (!capture) return;

  const { environment } = capture.frame;
  expect(environment.qualityTier).toBeTruthy();
  expect(environment.webglVersion).toMatch(/^webgl[12]$/);
  expect(environment.viewport.width).toBeGreaterThan(0);
  expect(environment.viewport.height).toBeGreaterThan(0);
  // The runtime never guesses this: only the harness knows how the browser was launched.
  expect(environment.rendererKind).toBe('unknown');

  expect(capture.frame.samples.length).toBeGreaterThan(0);
  for (const sample of capture.frame.samples) {
    expect(sample.frameMs).toBeGreaterThanOrEqual(0);
    expect(sample.renderBudgetScale).toBeGreaterThanOrEqual(0);
    expect(sample.renderBudgetScale).toBeLessThanOrEqual(1);
  }

  expect(capture.renderer).toBeTruthy();
  expect(capture.renderer?.render.calls).toBeGreaterThan(0);
  expect(capture.renderer?.render.triangles).toBeGreaterThan(0);
  expect(capture.renderer?.memory.geometries).toBeGreaterThan(0);

  expect(capture.build).toBeTruthy();
  // Not asserted complete: the world streams continuously, and the first baseline found
  // every 30-second capture ending mid-build with six to eight replacements behind it.
  // What the harness needs from this field is that it is present and typed, not settled.
  expect(typeof capture.build?.complete).toBe('boolean');
  expect(capture.build?.generationId).toBeGreaterThan(0);
  expect(capture.build?.estimatedSlices).toBeGreaterThan(0);
  expect(capture.build?.input.roads).toBeGreaterThan(0);
  expect(capture.build?.built.roads).toBeGreaterThan(0);

  expect(capture.source.featureCounts).toBeTruthy();
  // The counters are there and are counts, whatever the world was read from.
  const { tileSource } = capture.source;
  for (const key of ['cacheHits', 'networkFetches', 'workerDecodes', 'fallbackDecodes', 'decodeFailures'] as const) {
    expect(Number.isInteger(tileSource[key]) && tileSource[key] >= 0, key).toBe(true);
  }
  expect(worldData.length).toBeGreaterThan(0);

  expect(capture.renderOptions.quality).toBe(environment.qualityTier);
});

test('installs no global without the query parameter', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('canvas')).toBeVisible();
  expect(await page.evaluate(() => '__TERMINALVELOCITY_PERFORMANCE__' in window)).toBe(false);
});
