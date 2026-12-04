import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  findHeadlessShells,
  parsePackageManager,
  playwrightBrowserRoots,
  satisfiesRange,
  wranglerConfigPaths,
} from '../../scripts/lib/environment.mjs';

describe('satisfiesRange', () => {
  const vite = '^20.19.0 || >=22.12.0';

  it("reads package.json's engines range the way npm does", () => {
    expect(satisfiesRange('v22.23.4', vite)).toBe(true);
    expect(satisfiesRange('v20.19.0', vite)).toBe(true);
    expect(satisfiesRange('v24.0.0', vite)).toBe(true);
    expect(satisfiesRange('v20.18.9', vite)).toBe(false);
    expect(satisfiesRange('v22.11.0', vite)).toBe(false);
    // Caret holds the major: 21 is neither ^20 nor >=22.12.
    expect(satisfiesRange('v21.7.0', vite)).toBe(false);
  });

  it('refuses a range it cannot read instead of passing every version', () => {
    expect(() => satisfiesRange('v22.0.0', '~22.0.0')).toThrow('Unsupported range term');
  });
});

describe('parsePackageManager', () => {
  it('splits the packageManager field', () => {
    expect(parsePackageManager('pnpm@11.20.0')).toEqual({ name: 'pnpm', version: '11.20.0' });
    expect(parsePackageManager('pnpm@11.20.0+sha512.abc')).toEqual({ name: 'pnpm', version: '11.20.0' });
    expect(parsePackageManager(undefined)).toBeNull();
  });
});

describe('browser lookup', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function shell(root: string, revision: number) {
    const binary = join(root, `chromium_headless_shell-${revision}`, 'chrome-headless-shell-linux64');
    mkdirSync(binary, { recursive: true });
    writeFileSync(join(binary, 'chrome-headless-shell'), '');
  }

  it('lists every installed headless shell, newest first, across roots', () => {
    const root = mkdtempSync(join(tmpdir(), 'terminal-velocity-browsers-'));
    dir = root;
    const first = join(root, 'a');
    const second = join(root, 'b');
    shell(first, 1234);
    shell(second, 1243);
    // A full Chromium is not a headless shell, and an empty revision directory has no binary.
    mkdirSync(join(first, 'chromium-1250'), { recursive: true });
    mkdirSync(join(first, 'chromium_headless_shell-1300'), { recursive: true });
    const found = findHeadlessShells([first, second, join(root, 'missing')], 'linux');
    expect(found.map((entry) => entry.revision)).toEqual([1243, 1234]);
    expect(found[0].path).toBe(join(second, 'chromium_headless_shell-1243', 'chrome-headless-shell-linux64', 'chrome-headless-shell'));
  });

  it('looks where Playwright downloads to, after PLAYWRIGHT_BROWSERS_PATH', () => {
    expect(playwrightBrowserRoots({ PLAYWRIGHT_BROWSERS_PATH: '/opt/pw' }, '/home/u', 'linux'))
      .toEqual(['/opt/pw', join('/home/u', '.cache', 'ms-playwright')]);
    // 0 is Playwright's "inside node_modules", not a directory.
    expect(playwrightBrowserRoots({ PLAYWRIGHT_BROWSERS_PATH: '0' }, '/home/u', 'darwin'))
      .toEqual([join('/home/u', 'Library', 'Caches', 'ms-playwright')]);
  });
});

describe('wranglerConfigPaths', () => {
  it("finds wrangler login's token file per platform", () => {
    expect(wranglerConfigPaths({}, '/home/u', 'linux')[0]).toBe(join('/home/u', '.config', '.wrangler', 'config', 'default.toml'));
    expect(wranglerConfigPaths({}, '/Users/u', 'darwin')[0])
      .toBe(join('/Users/u', 'Library', 'Preferences', '.wrangler', 'config', 'default.toml'));
    expect(wranglerConfigPaths({ WRANGLER_HOME: '/w' }, '/home/u', 'linux')[0]).toBe(join('/w', 'config', 'default.toml'));
  });
});
