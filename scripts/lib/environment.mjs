// Pure pieces of scripts/doctor.mjs, kept free of side effects so tests can drive them.
// Node built-ins only: the doctor has to run before `pnpm install` has made anything else.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(text.trim());
  if (!match) throw new Error(`Not a version: ${text}`);
  return match.slice(1, 4).map(Number);
}

function compare(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

/**
 * Whether `version` satisfies an engines range made of `^x.y.z`, `>=x.y.z` and `x.y.z`
 * terms joined by `||` — the only forms package.json uses. Throws on anything else, so a
 * range this cannot read fails loudly instead of passing every Node.
 */
export function satisfiesRange(version, range) {
  const actual = parseVersion(version);
  return range.split('||').some((raw) => {
    const term = raw.trim();
    if (term.startsWith('>=')) return compare(actual, parseVersion(term.slice(2))) >= 0;
    if (term.startsWith('^')) {
      const floor = parseVersion(term.slice(1));
      return actual[0] === floor[0] && compare(actual, floor) >= 0;
    }
    if (/^\d/.test(term)) return compare(actual, parseVersion(term)) === 0;
    throw new Error(`Unsupported range term: ${term}`);
  });
}

/** `pnpm@11.20.0` -> `{ name: 'pnpm', version: '11.20.0' }`. */
export function parsePackageManager(field) {
  const match = /^([^@]+)@(\d+\.\d+\.\d+)/.exec(field ?? '');
  return match ? { name: match[1], version: match[2] } : null;
}

const HEADLESS_SHELL_BINARIES = {
  linux: ['chrome-headless-shell-linux64/chrome-headless-shell', 'chrome-headless-shell-linux-arm64/chrome-headless-shell'],
  darwin: ['chrome-headless-shell-mac-arm64/chrome-headless-shell', 'chrome-headless-shell-mac-x64/chrome-headless-shell'],
  win32: ['chrome-headless-shell-win64/chrome-headless-shell.exe'],
};

/** Where Playwright keeps downloaded browsers, most specific first. */
export function playwrightBrowserRoots(env, home, platform) {
  const roots = [];
  if (env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== '0') roots.push(env.PLAYWRIGHT_BROWSERS_PATH);
  if (platform === 'darwin') roots.push(join(home, 'Library', 'Caches', 'ms-playwright'));
  else if (platform === 'win32') roots.push(join(env.LOCALAPPDATA ?? join(home, 'AppData', 'Local'), 'ms-playwright'));
  else roots.push(join(env.XDG_CACHE_HOME ?? join(home, '.cache'), 'ms-playwright'));
  return roots;
}

/**
 * Every Chromium headless shell under `roots`, newest revision first. A machine that ships
 * its own browsers usually ships a different revision from the one this repo's Playwright
 * pins, and Playwright then refuses to launch at all; any of these can stand in for it
 * through NACKA_E2E_CHROMIUM (playwright.config.ts).
 */
export function findHeadlessShells(roots, platform) {
  const binaries = HEADLESS_SHELL_BINARIES[platform] ?? [];
  const found = [];
  for (const root of roots) {
    let entries;
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const match = /^chromium_headless_shell-(\d+)$/.exec(entry);
      if (!match) continue;
      for (const binary of binaries) {
        const path = join(root, entry, binary);
        if (existsSync(path)) found.push({ revision: Number(match[1]), path });
      }
    }
  }
  return found.sort((a, b) => b.revision - a.revision);
}

/** Where `wrangler login` stores its OAuth token. */
export function wranglerConfigPaths(env, home, platform) {
  const paths = [];
  if (env.WRANGLER_HOME) paths.push(join(env.WRANGLER_HOME, 'config', 'default.toml'));
  if (platform === 'darwin') paths.push(join(home, 'Library', 'Preferences', '.wrangler', 'config', 'default.toml'));
  else if (platform === 'win32') paths.push(join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'xdg.config', '.wrangler', 'config', 'default.toml'));
  else paths.push(join(env.XDG_CONFIG_HOME ?? join(home, '.config'), '.wrangler', 'config', 'default.toml'));
  paths.push(join(home, '.wrangler', 'config', 'default.toml'));
  return paths;
}
