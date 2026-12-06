import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
const DEFAULT_OUTPUT_DIR = 'performance-baseline';
const DEFAULT_VIEWPORT = { width: 1440, height: 900 };
const DEFAULT_WARMUP_SECONDS = 15;
const DEFAULT_DURATION_SECONDS = 30;
const WORLD_READY_TIMEOUT_MS = 240_000;
const STREAM_REPLACEMENT_TIMEOUT_MS = 300_000;

/** `quality: null` stores no render options, so the scenario measures whatever the app's
 * default is that day rather than a tier named here that the default has since moved off
 * (Performance from 2026-11-29 to 2026-12-05, Balanced since). */
const SCENARIOS = {
  'initial-default': { quality: null, waitForReplacement: false },
  'initial-balanced': { quality: 'balanced', waitForReplacement: false },
  'initial-performance': { quality: 'performance', waitForReplacement: false },
  'opening-bus-stream': { quality: 'balanced', waitForReplacement: true },
};

function usage() {
  return `Usage: pnpm perf:baseline -- [options]

Options:
  --output-dir <path>       Report directory (default: ${DEFAULT_OUTPUT_DIR})
  --base-url <url>          Running app URL (default: ${DEFAULT_BASE_URL})
  --viewport <width>x<height>  Browser viewport (default: ${DEFAULT_VIEWPORT.width}x${DEFAULT_VIEWPORT.height})
  --scenario <name[,name]>  Scenario(s): ${Object.keys(SCENARIOS).join(', ')}
                            (initial-default stores nothing and gets the app's default
                            tier; the others store the tier their name says)
  --warmup <seconds>        Ready-world warm-up window (default: ${DEFAULT_WARMUP_SECONDS})
  --duration <seconds>      Capture window (default: ${DEFAULT_DURATION_SECONDS})
  --revision <label>        Revision written into reports (default: local)
  --hardware                Launch without the default SwiftShader flags
  --help                    Show this help`;
}

/**
 * The revision `saveRenderOptions` stamps on stored options. Options stored without one are
 * read as written under the oldest defaults and migrated (`loadRenderOptions`), and the
 * revision-5 migration turns an untouched Performance into Balanced: until 2026-12-06 every
 * Performance capture here measured Balanced. Read from the source rather than copied, so
 * the next revision cannot bring that back unnoticed.
 */
async function renderOptionsRevision() {
  const source = await readFile(new URL('../src/world/render/renderOptions.ts', import.meta.url), 'utf8');
  const match = /export const RENDER_OPTIONS_REVISION = (\d+);/.exec(source);
  if (!match) throw new Error('RENDER_OPTIONS_REVISION not found in src/world/render/renderOptions.ts');
  return Number(match[1]);
}

function requireValue(argv, index, option) {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${option} requires a value`);
  return value;
}

function parseViewport(value) {
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(value);
  if (!match) throw new Error('--viewport must be WIDTHxHEIGHT');
  const width = Number(match[1]);
  const height = Number(match[2]);
  if (width < 320 || height < 240) throw new Error('--viewport must be at least 320x240');
  return { width, height };
}

function parseSeconds(value, option, allowZero) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0 || (!allowZero && seconds === 0) || seconds > 3_600) {
    throw new Error(`${option} must be ${allowZero ? 'between 0 and 3600' : 'greater than 0 and at most 3600'}`);
  }
  return seconds;
}

function parseBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('--base-url must be an absolute HTTP(S) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('--base-url must be an absolute HTTP(S) URL');
  }
  return url;
}

function parseOptions(argv) {
  const options = {
    outputDir: DEFAULT_OUTPUT_DIR,
    baseUrl: parseBaseUrl(DEFAULT_BASE_URL),
    viewport: DEFAULT_VIEWPORT,
    scenarios: ['initial-default'],
    warmupSeconds: DEFAULT_WARMUP_SECONDS,
    durationSeconds: DEFAULT_DURATION_SECONDS,
    revision: 'local',
    rendererKind: 'software',
  };
  const scenarios = [];

  for (let index = 0; index < argv.length; index += 1) {
    const option = argv[index];
    if (option === '--help') return { help: true };
    if (option === '--hardware') {
      options.rendererKind = 'hardware';
      continue;
    }
    if (!option.startsWith('--')) throw new Error(`Unexpected argument: ${option}`);
    const value = requireValue(argv, index, option);
    index += 1;
    if (option === '--output-dir') options.outputDir = value;
    else if (option === '--base-url') options.baseUrl = parseBaseUrl(value);
    else if (option === '--viewport') options.viewport = parseViewport(value);
    else if (option === '--warmup') options.warmupSeconds = parseSeconds(value, option, true);
    else if (option === '--duration') options.durationSeconds = parseSeconds(value, option, false);
    else if (option === '--revision') {
      if (!/^[A-Za-z0-9._-]+$/.test(value)) throw new Error('--revision may contain only letters, numbers, dot, underscore, and hyphen');
      options.revision = value;
    } else if (option === '--scenario') {
      scenarios.push(...value.split(',').filter(Boolean));
    } else {
      throw new Error(`Unknown option: ${option}`);
    }
  }

  if (scenarios.length) options.scenarios = scenarios;
  for (const scenario of options.scenarios) {
    if (!(scenario in SCENARIOS)) throw new Error(`Unknown scenario: ${scenario}`);
  }
  return options;
}

function captureUrl(baseUrl) {
  const url = new URL(baseUrl);
  url.searchParams.set('perfCapture', '1');
  return url.toString();
}

function round(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : null;
}

function nearestRank(values, percentile) {
  if (!values.length) return null;
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.ceil((percentile / 100) * sorted.length) - 1];
}

function summarizeFrames(samples) {
  const values = samples.map(({ frameMs }) => frameMs).filter(Number.isFinite);
  const scales = samples.map(({ renderBudgetScale }) => renderBudgetScale).filter(Number.isFinite);
  const p50Ms = nearestRank(values, 50);
  const p95Ms = nearestRank(values, 95);
  const p99Ms = nearestRank(values, 99);
  return {
    sampleCount: values.length,
    minMs: values.length ? round(Math.min(...values)) : null,
    maxMs: values.length ? round(Math.max(...values)) : null,
    p50Ms: p50Ms === null ? null : round(p50Ms),
    p95Ms: p95Ms === null ? null : round(p95Ms),
    p99Ms: p99Ms === null ? null : round(p99Ms),
    effectiveFps: {
      p50: p50Ms === null ? null : round(1000 / p50Ms),
      p95: p95Ms === null ? null : round(1000 / p95Ms),
      p99: p99Ms === null ? null : round(1000 / p99Ms),
    },
    longFramesOver25Ms: values.filter((value) => value > 25).length,
    longFramesOver50Ms: values.filter((value) => value > 50).length,
    renderBudgetScale: {
      min: scales.length ? round(Math.min(...scales)) : null,
      max: scales.length ? round(Math.max(...scales)) : null,
    },
  };
}

function errorRecord(error) {
  return {
    name: error instanceof Error ? error.name : 'Error',
    message: error instanceof Error ? error.message : String(error),
  };
}

function markdownValue(value) {
  return value === null || value === undefined ? 'n/a' : String(value);
}

function comparisonTable(reports) {
  const rows = reports.map((report) => [
    report.scenario.id,
    report.status,
    markdownValue(report.frame?.sampleCount),
    markdownValue(report.frame?.p50Ms),
    markdownValue(report.frame?.p95Ms),
    markdownValue(report.frame?.p99Ms),
    markdownValue(report.frame?.longFramesOver50Ms),
  ]);
  return [
    '# Performance baseline comparison',
    '',
    `Generated: ${new Date().toISOString()}`,
    '',
    '| Scenario | Status | Samples | p50 ms | p95 ms | p99 ms | Frames >50 ms |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: |',
    ...rows.map((row) => `| ${row.join(' | ')} |`),
    '',
    'Each row matches the JSON report with the same scenario id and contains measurements from one fresh browser context.',
    '',
  ].join('\n');
}

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function waitForWorldReady(page) {
  await page.waitForFunction(
    () => Boolean(window.__TERMINALVELOCITY_PERFORMANCE__),
    undefined,
    { timeout: WORLD_READY_TIMEOUT_MS },
  );
  await page.evaluate(async () => window.__TERMINALVELOCITY_PERFORMANCE__?.ready);
  const state = await page.waitForFunction(() => {
    if (!document.querySelector('.world-curtain')) return 'ready';
    return document.querySelector('.world-load-error') ? 'error' : null;
  }, undefined, { timeout: WORLD_READY_TIMEOUT_MS });
  if (await state.jsonValue() === 'error') throw new Error('World loading entered its error status');
}

async function waitForStreamReplacement(page, initialReplacementCount) {
  await page.waitForFunction(async (count) => {
    const snapshot = await window.__TERMINALVELOCITY_PERFORMANCE__?.snapshot();
    return (snapshot?.build?.replacementCount ?? 0) > count;
  }, initialReplacementCount, { timeout: STREAM_REPLACEMENT_TIMEOUT_MS, polling: 500 });
}

async function runScenario(browser, options, scenarioId, outputDir) {
  const definition = SCENARIOS[scenarioId];
  const baseName = `${options.revision}--${scenarioId}`;
  const reportPath = resolve(outputDir, `${baseName}.json`);
  const screenshotPath = resolve(outputDir, `${baseName}.failure.png`);
  const startedAt = new Date().toISOString();
  let context;
  let page;
  let report;

  try {
    context = await browser.newContext({ viewport: options.viewport });
    page = await context.newPage();
    if (definition.quality) {
      await page.addInitScript(({ quality, revision }) => {
        localStorage.setItem('terminalvelocity:render-options', JSON.stringify({ quality, revision }));
      }, { quality: definition.quality, revision: options.renderOptionsRevision });
    }
    await page.goto(captureUrl(options.baseUrl), { waitUntil: 'domcontentloaded', timeout: WORLD_READY_TIMEOUT_MS });
    await waitForWorldReady(page);

    if (definition.waitForReplacement) {
      const initial = await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.snapshot());
      await waitForStreamReplacement(page, initial?.build?.replacementCount ?? 0);
    }

    // Warm up before starting the sampler, not after. Starting first put the whole
    // warm-up window inside the sample set, which is exactly what warming is meant to
    // exclude: the first measured baseline had a 27.5-second frame in it, and a p95 that
    // described a world still finishing its opening build rather than steady state.
    await page.waitForTimeout(options.warmupSeconds * 1000);
    await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.start());
    await page.waitForTimeout(options.durationSeconds * 1000);
    const capture = await page.evaluate(() => window.__TERMINALVELOCITY_PERFORMANCE__?.stop());
    if (!capture) throw new Error('Performance bridge returned no capture snapshot');
    // A report labelled with one tier and measured on another is worse than no report.
    const appliedQuality = capture.renderOptions?.quality ?? null;
    if (definition.quality && appliedQuality !== definition.quality) {
      throw new Error(`Asked for the ${definition.quality} tier, but the app applied ${appliedQuality}`);
    }
    const devicePixelRatio = await page.evaluate(() => window.devicePixelRatio);
    const environment = {
      ...capture.frame.environment,
      scenarioId,
      qualityTier: appliedQuality,
      viewport: options.viewport,
      devicePixelRatio,
      rendererKind: options.rendererKind,
      warmupDurationMs: options.warmupSeconds * 1000,
      sampleDurationMs: options.durationSeconds * 1000,
      buildRevision: options.revision,
    };
    report = {
      schemaVersion: 1,
      status: 'complete',
      startedAt,
      completedAt: new Date().toISOString(),
      scenario: { id: scenarioId, quality: appliedQuality },
      environment,
      frame: summarizeFrames(capture.frame.samples),
      capture,
    };
  } catch (error) {
    try {
      await page?.screenshot({ path: screenshotPath, fullPage: true });
    } catch {
      // The JSON record remains useful even if Chromium failed before a page could paint.
    }
    report = {
      schemaVersion: 1,
      status: 'failed',
      startedAt,
      completedAt: new Date().toISOString(),
      scenario: { id: scenarioId, quality: definition.quality ?? 'default' },
      run: { baseUrl: options.baseUrl.toString(), rendererKind: options.rendererKind },
      error: errorRecord(error),
      screenshot: screenshotPath,
    };
  } finally {
    await writeJson(reportPath, report);
    await context?.close();
  }
  return report;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv[0] === '--') argv.shift();
  const options = parseOptions(argv);
  if (options.help) {
    console.log(usage());
    return;
  }
  options.renderOptionsRevision = await renderOptionsRevision();
  const outputDir = resolve(options.outputDir);
  await mkdir(outputDir, { recursive: true });
  const launchOptions = options.rendererKind === 'software'
    ? { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }
    : {};
  const browser = await chromium.launch(launchOptions);
  let reports;
  try {
    reports = [];
    for (const scenarioId of options.scenarios) {
      console.log(`Capturing ${scenarioId} (${options.rendererKind})`);
      reports.push(await runScenario(browser, options, scenarioId, outputDir));
    }
  } finally {
    await browser.close();
  }
  await writeFile(resolve(outputDir, 'comparison.md'), comparisonTable(reports), 'utf8');
  if (reports.some((report) => report.status === 'failed')) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
