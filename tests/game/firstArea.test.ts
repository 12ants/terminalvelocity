import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENING_RIDE, START_PLACE } from '@/game/config';
import { bootPlace, firstPlace, prefetchIntroArea, startFirstArea } from '@/game/firstArea';
import { RESUME_STORAGE_KEY } from '@/game/saveGame';
import { worldCacheKey } from '@/game/terminalVelocityRuntime';
import { markStraightToIntro, takeStraightToIntro } from '@/game/titleScreen';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { lookupPrecomputedArea, resetAreaManifestCache } from '@/world/providers/areaManifestCache';

const SAVED = { lng: 18.0717, lat: 59.3257 };
const AREA = { source: 'maplibre', roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
const key = worldCacheKey('maplibre', START_PLACE);
const MANIFEST = {
  entries: [{ key, origin: WORLD_ORIGIN, file: 'title.json' }], starts: { title: 'title.json', intro: 'intro.json' },
};
const ok = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
let fetchMock: ReturnType<typeof vi.fn<(url: string) => Promise<Response>>>;
const areaRequests = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('title.json')).length;
const signal = () => new AbortController().signal;

beforeEach(() => {
  resetAreaManifestCache();
  fetchMock = vi.fn(async (url: string) => ok(url.endsWith('manifest.json') ? MANIFEST : AREA));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  document.head.replaceChildren();
  window.history.replaceState(null, '', '/');
});

describe('the first area', () => {
  it('is the saved place, the bus\'s start for the intro, and the title\'s otherwise', () => {
    expect(firstPlace(SAVED, true, false)).toBe(SAVED);
    expect(firstPlace(undefined, true, false)).toBe(OPENING_RIDE.from);
    expect(firstPlace(undefined, true, true)).toBe(START_PLACE);
    expect(firstPlace(undefined, false, false)).toBe(START_PLACE);
  });

  it('is read from what the page was left, without taking it', () => {
    expect(bootPlace()).toBe(START_PLACE);
    markStraightToIntro(sessionStorage);
    expect(bootPlace()).toBe(OPENING_RIDE.from);
    expect(takeStraightToIntro(sessionStorage)).toBe(true);
    localStorage.setItem(RESUME_STORAGE_KEY, JSON.stringify({ place: SAVED, timeOfDay: 12 }));
    expect(bootPlace()).toEqual(SAVED);
  });

  it('is handed to the load that asks for it, once', async () => {
    startFirstArea(START_PLACE);
    expect(await lookupPrecomputedArea(key, WORLD_ORIGIN, signal())).toEqual(AREA);
    expect(areaRequests()).toBe(1);
    await lookupPrecomputedArea(key, WORLD_ORIGIN, signal());
    expect(areaRequests()).toBe(2);
  });

  it('is left alone by a load of another place, and asked for again after a failure', async () => {
    startFirstArea(START_PLACE);
    expect(await lookupPrecomputedArea('elsewhere', WORLD_ORIGIN, signal())).toBeNull();
    fetchMock.mockImplementationOnce(async () => ok(MANIFEST));
    resetAreaManifestCache();
    let failed = false;
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('manifest.json')) return ok(MANIFEST);
      if (failed) return ok(AREA);
      failed = true;
      throw new Error('offline');
    });
    startFirstArea(START_PLACE);
    expect(await lookupPrecomputedArea(key, WORLD_ORIGIN, signal())).toEqual(AREA);
  });
});

describe('the intro\'s area, behind the title', () => {
  it('is asked for as the game\'s own fetch will be', async () => {
    expect(await prefetchIntroArea({})).toBe(true);
    const link = document.head.querySelector('link[rel=prefetch]') as HTMLLinkElement;
    expect(link.getAttribute('href')).toBe('/worldcache/areas/intro.json');
    expect(link.crossOrigin).toBe('anonymous');
  });

  it('is not on a connection that saves data', async () => {
    expect(await prefetchIntroArea({ saveData: true })).toBe(false);
    expect(document.head.querySelector('link')).toBeNull();
  });
});
