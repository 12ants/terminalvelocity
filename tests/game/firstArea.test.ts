import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { START_PLACE } from '@/game/config';
import { bootPlace, firstPlace, startFirstArea } from '@/game/firstArea';
import { RESUME_STORAGE_KEY } from '@/game/saveGame';
import { worldCacheKey } from '@/game/terminalVelocityRuntime';
import { WORLD_ORIGIN } from '@/game/worldOrigin';
import { lookupPrecomputedArea, resetAreaManifestCache } from '@/world/providers/areaManifestCache';

const SAVED = { lng: 18.0717, lat: 59.3257 };
const AREA = { source: 'maplibre', roads: [], buildings: [], water: [], parks: [], labels: [], objects: [] };
const key = worldCacheKey('maplibre', START_PLACE);
const MANIFEST = {
  entries: [{ key, origin: WORLD_ORIGIN, file: 'title.json' }], start: 'title.json',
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
});

describe('the first area', () => {
  it('is the saved place, and the title\'s for all it starts', () => {
    expect(firstPlace(SAVED)).toBe(SAVED);
    expect(firstPlace(undefined)).toBe(START_PLACE);
  });

  it('is read from what the page was left', () => {
    expect(bootPlace()).toBe(START_PLACE);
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
