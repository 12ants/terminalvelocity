import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookUpPlace } from '@/game/placeLookup';
import { resetForNewGameLink } from '@/game/resetGame';
import { addressAfter, readStartLink } from '@/game/startLink';
import { AUTOSAVE_STORAGE_KEY, RESUME_STORAGE_KEY, SAVE_SLOTS_STORAGE_KEY } from '@/game/saveGame';
import { USER_SETTINGS_STORAGE_KEY } from '@/game/userSettings';
import { STORY_ENGINE_STORAGE_KEY } from '@/story/storyEngine';
import { RENDER_OPTIONS_STORAGE_KEY } from '@/world/render/renderOptions';

describe('a link that starts the game', () => {
  it('is a new game, the speed test, or else a place', () => {
    expect(readStartLink('/new', '/')).toEqual({ kind: 'new' });
    expect(readStartLink('/New/', '/')).toEqual({ kind: 'new' });
    expect(readStartLink('/test', '/')).toEqual({ kind: 'test' });
    expect(readStartLink('/me', '/')).toEqual({ kind: 'me' });
    expect(readStartLink('/tokyo', '/')).toEqual({ kind: 'place', name: 'tokyo' });
    expect(readStartLink('/New%20York', '/')).toEqual({ kind: 'place', name: 'New York' });
    expect(readStartLink('/new+york', '/')).toEqual({ kind: 'place', name: 'new york' });
    expect(readStartLink('/G%C3%B6teborg', '/')).toEqual({ kind: 'place', name: 'Göteborg' });
  });

  it('is nothing at the game\'s own address, deeper than one name, or unreadable', () => {
    for (const path of ['/', '/index.html', '/worldcache/tiles/14', '/%E0%A4%A', '/%20']) {
      expect(readStartLink(path, '/'), path).toBeNull();
    }
  });

  it('is read under a base path as well', () => {
    expect(readStartLink('/terminalvelocity/', '/terminalvelocity/')).toBeNull();
    expect(readStartLink('/terminalvelocity/new', '/terminalvelocity/')).toEqual({ kind: 'new' });
  });

  it('gives way to the game\'s own address, taking a room along to a place only', () => {
    expect(addressAfter({ kind: 'new' }, '', '/')).toBe('/');
    expect(addressAfter({ kind: 'new' }, '?dev=1&room=abc-def', '/')).toBe('/?dev=1');
    expect(addressAfter({ kind: 'test' }, '?room=abc-def', '/')).toBe('/');
    expect(addressAfter({ kind: 'place', name: 'tokyo' }, '?room=abc-def', '/')).toBe('/?room=abc-def');
  });

  it('puts the settings back for a new game, and keeps the saves', () => {
    const removed: string[] = [];
    resetForNewGameLink({ removeItem: (key) => { removed.push(key); } });
    expect(removed).toEqual(expect.arrayContaining([
      USER_SETTINGS_STORAGE_KEY, RENDER_OPTIONS_STORAGE_KEY, RESUME_STORAGE_KEY, STORY_ENGINE_STORAGE_KEY,
    ]));
    expect(removed).not.toContain(SAVE_SLOTS_STORAGE_KEY);
    expect(removed).not.toContain(AUTOSAVE_STORAGE_KEY);
  });

  it('reaches the game on Vercel, and a missing tile still does not', () => {
    const { rewrites } = JSON.parse(readFileSync(resolve(__dirname, '../../vercel.json'), 'utf8')) as {
      rewrites: Array<{ source: string; destination: string }>;
    };
    // One each: the first does not take a link that ends in a slash.
    expect(rewrites).toEqual([
      { source: '/:start([^/.]+)', destination: '/index.html' },
      { source: '/:start([^/.]+)/', destination: '/index.html' },
    ]);
  });
});

describe('looking a place up', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const answer = (body: unknown, status = 200) => {
    const fetchImpl = vi.fn<(url: string) => Promise<Response>>(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetchImpl);
    return fetchImpl;
  };
  const signal = new AbortController().signal;

  it('takes Nominatim\'s first answer', async () => {
    const fetchImpl = answer([{ lat: '40.7127281', lon: '-74.0060152' }]);
    expect(await lookUpPlace('New York', signal)).toEqual({ lng: -74.0060152, lat: 40.7127281 });
    expect(fetchImpl.mock.calls[0][0]).toBe('https://nominatim.openstreetmap.org/search?q=New+York&format=jsonv2&limit=1');
  });

  it('tells a place that is not there from a search that failed', async () => {
    answer([]);
    expect(await lookUpPlace('zzqqxx', signal)).toBeNull();
    const failing = answer({}, 503);
    await expect(lookUpPlace('tokyo', signal)).rejects.toThrow('503');
    expect(failing).toHaveBeenCalledTimes(2);
    answer([{ lat: 'x' }]);
    await expect(lookUpPlace('tokyo', signal)).rejects.toThrow();
  });
});
