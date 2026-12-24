import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RESUME_STORAGE_KEY } from '@/game/saveGame';
import { markStraightToIntro, takeStraightToIntro } from '@/game/titleScreen';
import { normalizeBasePath, startPreloadScript } from '../../build-meta';

const AREA = 'djurgarden.aaaaaaaaaa.json';
const INTRO_AREA = 'nacka.bbbbbbbbbb.json';
let root: string;
let areas: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'start-preload-'));
  areas = join(root, 'vendor/worldcache/areas');
  mkdirSync(areas, { recursive: true });
  writeFileSync(join(areas, 'manifest.json'), JSON.stringify({ entries: [], starts: { title: AREA, intro: INTRO_AREA } }));
  writeFileSync(join(areas, AREA), '{}');
  writeFileSync(join(areas, INTRO_AREA), '{}');
});

afterEach(() => {
  rmSync(root, { recursive: true });
  document.head.replaceChildren();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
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

  it('asks for the intro\'s area on the reload NEW GAME makes, and leaves its flag for the game', () => {
    markStraightToIntro(sessionStorage);
    expect(run()[1].getAttribute('href')).toBe(`/worldcache/areas/${INTRO_AREA}`);
    expect(takeStraightToIntro(sessionStorage)).toBe(true);
  });

  it('stays with the title\'s area in a room, which has no intro', () => {
    markStraightToIntro(sessionStorage);
    window.history.replaceState(null, '', '/?room=abc');
    expect(run()[1].getAttribute('href')).toBe(`/worldcache/areas/${AREA}`);
  });

  it('asks for nothing when a load has left somewhere else to resume', () => {
    localStorage.setItem(RESUME_STORAGE_KEY, '{}');
    expect(run()).toEqual([]);
  });

  it('is left out of a build that has no start area', () => {
    rmSync(join(areas, AREA));
    expect(startPreloadScript(root)).toBeNull();
    rmSync(join(areas, 'manifest.json'));
    expect(startPreloadScript(root)).toBeNull();
  });
});
