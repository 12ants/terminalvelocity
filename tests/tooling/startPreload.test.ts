import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RESUME_STORAGE_KEY } from '@/game/saveGame';
import { normalizeBasePath, startPreloadScript } from '../../build-meta';

const AREA = 'djurgarden.aaaaaaaaaa.json';
let root: string;
let areas: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'start-preload-'));
  areas = join(root, 'vendor/worldcache/areas');
  mkdirSync(areas, { recursive: true });
  writeFileSync(join(areas, 'manifest.json'), JSON.stringify({ entries: [], start: AREA }));
  writeFileSync(join(areas, AREA), '{}');
});

afterEach(() => {
  rmSync(root, { recursive: true });
  document.head.replaceChildren();
  localStorage.clear();
});

const run = (base?: string) => {
  new Function(startPreloadScript(root, base)!)();
  return [...document.head.querySelectorAll('link')];
};

describe('normalizeBasePath', () => {
  it('normalizes empty, root, and subpath values with single leading and trailing slashes', () => {
    expect(normalizeBasePath()).toBe('/');
    expect(normalizeBasePath('')).toBe('/');
    expect(normalizeBasePath('/')).toBe('/');
    expect(normalizeBasePath('//')).toBe('/');
    expect(normalizeBasePath('/terminalvelocity')).toBe('/terminalvelocity/');
    expect(normalizeBasePath('terminalvelocity/')).toBe('/terminalvelocity/');
    expect(normalizeBasePath('/terminalvelocity//')).toBe('/terminalvelocity/');
  });
});

describe('the start area\'s preload', () => {
  it('asks for the manifest and the area it names, as the game\'s own fetch will', () => {
    const links = run();
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/worldcache/areas/manifest.json', `/worldcache/areas/${AREA}`]);
    for (const link of links) {
      expect(link.rel).toBe('preload');
      expect(link.as).toBe('fetch');
      expect(link.crossOrigin).toBe('anonymous');
    }
  });

  it('prefixes preload links with the configured base path on subpath deploys', () => {
    const links = run('/terminalvelocity/');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/terminalvelocity/worldcache/areas/manifest.json',
      `/terminalvelocity/worldcache/areas/${AREA}`,
    ]);
  });

  it('asks for nothing when a load has left somewhere else to resume', () => {
    localStorage.setItem(RESUME_STORAGE_KEY, '{}');
    expect(run()).toEqual([]);
  });

  it('asks for it for a link to a new game, and not for one to a place or the speed test', () => {
    try {
      window.history.replaceState(null, '', '/new');
      expect(run()).toHaveLength(2);
      document.head.replaceChildren();
      for (const path of ['/tokyo', '/test', '/newport']) {
        window.history.replaceState(null, '', path);
        expect(run(), path).toEqual([]);
      }
    } finally {
      window.history.replaceState(null, '', '/');
    }
  });

  it('is left out of a build that has no start area', () => {
    rmSync(join(areas, AREA));
    expect(startPreloadScript(root)).toBeNull();
    rmSync(join(areas, 'manifest.json'));
    expect(startPreloadScript(root)).toBeNull();
  });
});
