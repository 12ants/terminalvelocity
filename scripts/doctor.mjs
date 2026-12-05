#!/usr/bin/env node
// Checks that this checkout can run and test, and says what to do about anything
// that cannot. Changes nothing unless --export-to is given (see the browser check).
//
// Usage: node scripts/doctor.mjs [--check name,name] [--export-to <path>] [--quiet]
//   (or `pnpm doctor`)
//
//   --check     run only these checks: node, pnpm, deps, browser, tiles, rtk
//   --export-to  when Playwright's pinned Chromium is missing but another revision is
//               installed, append `export TERMINALVELOCITY_E2E_CHROMIUM=...` here instead of failing
//               (bootstrap.sh passes Claude Code's $CLAUDE_ENV_FILE). Not --env-file:
//               Node takes that flag for itself, even after the script name
//   --quiet     print only what needs attention
//
// Exits 1 when a required check fails. rtk and tiles are advisory.
//
// Node built-ins only, apart from the browser check's lazy Playwright import: this runs
// before `pnpm install` on a fresh checkout.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  findHeadlessShells,
  parsePackageManager,
  playwrightBrowserRoots,
  satisfiesRange,
} from './lib/environment.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const CHECKS = ['node', 'pnpm', 'deps', 'browser', 'tiles', 'rtk'];

function parseArgs(argv) {
  const options = { checks: CHECKS, envFile: null, quiet: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--quiet') options.quiet = true;
    else if (arg === '--check') options.checks = (argv[++index] ?? '').split(',').filter(Boolean);
    else if (arg === '--export-to') options.envFile = argv[++index] || null;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  const unknown = options.checks.filter((name) => !CHECKS.includes(name));
  if (unknown.length) throw new Error(`Unknown check: ${unknown.join(', ')} (known: ${CHECKS.join(', ')})`);
  return options;
}

const ok = (detail) => ({ status: 'ok', detail });
const warn = (detail, fix) => ({ status: 'warn', detail, fix });
const fail = (detail, fix) => ({ status: 'fail', detail, fix });

function run(command, args) {
  return execFileSync(command, args, {
    cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20_000,
    shell: process.platform === 'win32',
  }).trim();
}

function checkNode() {
  const range = packageJson.engines?.node;
  if (!range) return ok(process.version);
  return satisfiesRange(process.version, range)
    ? ok(`${process.version} (needs ${range})`)
    : fail(`${process.version}, but Vite needs ${range}`, 'install a supported Node, e.g. `nvm install 22`');
}

function checkPnpm() {
  const pinned = parsePackageManager(packageJson.packageManager);
  let version;
  try {
    version = run('pnpm', ['--version']);
  } catch {
    return fail('not installed', `\`corepack enable\`, or \`npm install -g pnpm@${pinned?.version ?? 'latest'}\``);
  }
  if (pinned && version !== pinned.version) {
    // pnpm switches itself to the packageManager version when it runs a script here, so a
    // different global pnpm works; this is only worth knowing when output looks odd.
    return warn(`${version} on PATH, repo pins ${pinned.version}`, '`corepack enable` to pick up the pinned version');
  }
  return ok(version);
}

function checkDeps() {
  if (!existsSync(join(root, 'node_modules', '.modules.yaml'))) {
    return fail('node_modules is missing', '`pnpm install` (or scripts/bootstrap.sh)');
  }
  // pnpm keeps a copy of the lockfile it installed from. Comparing contents rather than
  // timestamps means editing package.json's scripts, or a fresh clone's mtimes, is not
  // mistaken for a stale install.
  const installedLock = join(root, 'node_modules', '.pnpm', 'lock.yaml');
  if (!existsSync(installedLock)) return ok('installed');
  return readFileSync(installedLock, 'utf8') === readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8')
    ? ok('installed from the current pnpm-lock.yaml')
    : fail('node_modules was installed from a different pnpm-lock.yaml', '`pnpm install`');
}

async function launches(executablePath) {
  const { chromium } = await import('@playwright/test');
  const browser = await chromium.launch({
    timeout: 30_000,
    ...(executablePath ? { executablePath } : {}),
  });
  await browser.close();
}

function revisionOf(error) {
  return /chromium_headless_shell-(\d+)/.exec(String(error?.message ?? error))?.[1];
}

async function checkBrowser(options) {
  try {
    await import('@playwright/test');
  } catch {
    return fail('Playwright is not installed', '`pnpm install` first');
  }
  const configured = process.env.TERMINALVELOCITY_E2E_CHROMIUM;
  if (configured) {
    try {
      await launches(configured);
      return ok(`TERMINALVELOCITY_E2E_CHROMIUM=${configured}`);
    } catch (error) {
      return fail(`TERMINALVELOCITY_E2E_CHROMIUM=${configured} does not launch: ${String(error.message).split('\n')[0]}`,
        'unset it, or point it at a working chrome-headless-shell');
    }
  }
  let pinnedError;
  try {
    await launches();
    return ok("Playwright's pinned Chromium launches");
  } catch (error) {
    pinnedError = error;
  }
  const pinned = revisionOf(pinnedError);
  const roots = playwrightBrowserRoots(process.env, homedir(), process.platform);
  for (const shell of findHeadlessShells(roots, process.platform)) {
    try {
      await launches(shell.path);
    } catch {
      continue;
    }
    const line = `export TERMINALVELOCITY_E2E_CHROMIUM=${shell.path}`;
    if (options.envFile) {
      const existing = existsSync(options.envFile) ? readFileSync(options.envFile, 'utf8') : '';
      if (!existing.includes(line)) appendFileSync(options.envFile, `${line}\n`);
      process.env.TERMINALVELOCITY_E2E_CHROMIUM = shell.path;
      return ok(`pinned revision ${pinned ?? '?'} is missing; e2e uses installed revision ${shell.revision} (TERMINALVELOCITY_E2E_CHROMIUM)`);
    }
    return fail(`pinned revision ${pinned ?? '?'} is missing; revision ${shell.revision} is installed`,
      `\`pnpm exec playwright install chromium\`, or \`${line}\``);
  }
  return fail(`Playwright's Chromium${pinned ? ` (revision ${pinned})` : ''} does not launch`,
    '`pnpm exec playwright install chromium`');
}

function checkTiles() {
  const tiles = join(root, 'vendor', 'worldcache', 'tiles');
  if (!existsSync(tiles)) return warn('vendor/worldcache/tiles is missing; every tile comes from the network', '`pnpm prefetch:world`');
  const zooms = readdirSync(tiles);
  return ok(`committed tile cache present (zoom ${zooms.join(', ')})`);
}

function checkRtk() {
  try {
    return ok(run('rtk', ['--version']));
  } catch {
    return warn('not installed (optional: trims tool output for AI agents)',
      'see "RTK" in README.md');
  }
}

const RUNNERS = {
  node: checkNode, pnpm: checkPnpm, deps: checkDeps, browser: checkBrowser,
  tiles: checkTiles, rtk: checkRtk,
};
const ADVISORY = new Set(['tiles', 'rtk']);
const MARK = { ok: '✓', warn: '!', fail: '✗' };

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    const header = readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').slice(1);
    const end = header.findIndex((line) => !line.startsWith('//'));
    console.log(header.slice(0, end).map((line) => line.replace(/^\/\/ ?/, '')).join('\n'));
    return 0;
  }
  let failed = 0;
  const lines = [];
  for (const name of options.checks) {
    let result;
    try {
      result = await RUNNERS[name](options);
    } catch (error) {
      result = fail(String(error?.message ?? error).split('\n')[0]);
    }
    if (result.status === 'fail' && ADVISORY.has(name)) result.status = 'warn';
    if (result.status === 'fail') failed += 1;
    if (options.quiet && result.status === 'ok') continue;
    lines.push(`  ${MARK[result.status]} ${name.padEnd(9)}${result.detail}`);
    if (result.fix) lines.push(`  ${' '.repeat(11)}fix: ${result.fix}`);
  }
  if (!options.quiet || lines.length) console.log(['terminalvelocity doctor', ...lines].join('\n'));
  else console.log(`terminalvelocity doctor: ${options.checks.join(', ')} ok`);
  return failed ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (error) => {
  console.error(`doctor: ${error.message}`);
  process.exitCode = 2;
});
