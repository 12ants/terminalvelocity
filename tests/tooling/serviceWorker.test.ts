import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';

const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../vendor/sw.js'), 'utf8');
const ORIGIN = 'https://game.test';

/** What the deployment currently serves, by path. */
let site: Record<string, string>;
let offline: boolean;
let stored: Map<string, Response>;
let onFetch: (event: unknown) => void;

const pathOf = (request: Request | string) => new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname;

/** The worker's own globals, stood in for by one cache and the `site` above. */
beforeEach(() => {
  site = {};
  offline = false;
  stored = new Map();
  const cache = {
    match: async (request: Request | string) => stored.get(pathOf(request))?.clone(),
    put: async (request: Request | string, response: Response) => { stored.set(pathOf(request), response); },
    delete: async (request: Request | string) => stored.delete(pathOf(request)),
    keys: async () => [...stored.keys()].map((path) => new Request(`${ORIGIN}${path}`)),
  };
  const caches = { open: async () => cache, match: cache.match };
  const fetchSite = async (request: Request) => {
    if (offline) throw new TypeError('offline');
    const body = site[pathOf(request)];
    return body === undefined ? new Response('', { status: 404 }) : new Response(body);
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) => { if (type === 'fetch') onFetch = listener; },
  };
  new Function('self', 'caches', 'fetch', source)(self, caches, fetchSite);
});

async function get(path: string): Promise<string> {
  let answer: Promise<Response> | undefined;
  onFetch({ request: new Request(`${ORIGIN}${path}`), respondWith: (response: Promise<Response>) => { answer = response; } });
  const text = await (await answer!).text();
  await new Promise((done) => setTimeout(done)); // the cache write is not awaited by the answer
  return text;
}

describe('the service worker\'s world cache', () => {
  const AREAS = '/worldcache/areas/';
  const TILES = '/worldcache/tiles/';

  it('serves a rebuilt area after a deploy and drops the one it replaced', async () => {
    site = { [`${AREAS}manifest.json`]: '{"file":"nacka.aaaaaaaaaa.json"}', [`${AREAS}nacka.aaaaaaaaaa.json`]: 'A' };
    await get(`${AREAS}manifest.json`);
    expect(await get(`${AREAS}nacka.aaaaaaaaaa.json`)).toBe('A');
    // What a player from before the hashed names still holds.
    stored.set(`${AREAS}nacka.json`, new Response('older'));

    site = { [`${AREAS}manifest.json`]: '{"file":"nacka.bbbbbbbbbb.json"}', [`${AREAS}nacka.bbbbbbbbbb.json`]: 'B' };
    await get(`${AREAS}manifest.json`);
    expect(await get(`${AREAS}nacka.bbbbbbbbbb.json`)).toBe('B');
    expect([...stored.keys()].sort()).toEqual([`${AREAS}manifest.json`, `${AREAS}nacka.bbbbbbbbbb.json`]);
  });

  it('keeps an area whose name a new deploy still lists, and answers it without the network', async () => {
    site = { [`${AREAS}manifest.json`]: '{"at":1,"file":"nacka.aaaaaaaaaa.json"}', [`${AREAS}nacka.aaaaaaaaaa.json`]: 'A' };
    await get(`${AREAS}manifest.json`);
    await get(`${AREAS}nacka.aaaaaaaaaa.json`);
    site = { [`${AREAS}manifest.json`]: '{"at":2,"file":"nacka.aaaaaaaaaa.json"}' };
    await get(`${AREAS}manifest.json`);
    expect(await get(`${AREAS}nacka.aaaaaaaaaa.json`)).toBe('A');
  });

  it('drops the cached tiles when their manifest changes, and only then', async () => {
    site = { [`${TILES}manifest.json`]: '1', [`${TILES}14/1/2.pbf`]: 'old' };
    await get(`${TILES}manifest.json`);
    await get(`${TILES}14/1/2.pbf`);
    site[`${TILES}14/1/2.pbf`] = 'new';
    await get(`${TILES}manifest.json`);
    expect(await get(`${TILES}14/1/2.pbf`)).toBe('old');

    site[`${TILES}manifest.json`] = '2';
    stored.set('/worldcache/elevation/13/1/2.webp', new Response('ground'));
    await get(`${TILES}manifest.json`);
    expect(await get(`${TILES}14/1/2.pbf`)).toBe('new');
    expect(stored.has('/worldcache/elevation/13/1/2.webp')).toBe(true);
  });

  it('still answers the manifest and the area offline', async () => {
    site = { [`${AREAS}manifest.json`]: '{"file":"nacka.aaaaaaaaaa.json"}', [`${AREAS}nacka.aaaaaaaaaa.json`]: 'A' };
    await get(`${AREAS}manifest.json`);
    await get(`${AREAS}nacka.aaaaaaaaaa.json`);
    offline = true;
    expect(await get(`${AREAS}manifest.json`)).toContain('nacka.aaaaaaaaaa.json');
    expect(await get(`${AREAS}nacka.aaaaaaaaaa.json`)).toBe('A');
  });

  it('derives its cache prefixes from its scope when deployed under a subpath', async () => {
    const base = '/terminalvelocity/';
    const subStored = new Map<string, Response>();
    const subSite: Record<string, string> = {
      [base]: '<html>shell</html>',
      [`${base}worldcache/areas/manifest.json`]: '{"file":"nacka.aaaaaaaaaa.json"}',
      [`${base}worldcache/areas/nacka.aaaaaaaaaa.json`]: 'A',
    };
    let subOffline = false;
    let subFetch: ((event: unknown) => void) | undefined;
    const cache = {
      match: async (request: Request | string) => subStored.get(pathOf(request))?.clone(),
      put: async (request: Request | string, response: Response) => { subStored.set(pathOf(request), response); },
      delete: async (request: Request | string) => subStored.delete(pathOf(request)),
      keys: async () => [...subStored.keys()].map((path) => new Request(`${ORIGIN}${path}`)),
    };
    const caches = { open: async () => cache, match: cache.match };
    const fetchSite = async (request: Request) => {
      if (subOffline) throw new TypeError('offline');
      const body = subSite[pathOf(request)];
      return body === undefined ? new Response('', { status: 404 }) : new Response(body);
    };
    const workerSelf = {
      location: { origin: ORIGIN, href: `${ORIGIN}${base}sw.js` },
      registration: { scope: `${ORIGIN}${base}` },
      addEventListener: (type: string, listener: (event: unknown) => void) => { if (type === 'fetch') subFetch = listener; },
    };
    new Function('self', 'caches', 'fetch', source)(workerSelf, caches, fetchSite);

    const request = async (path: string, mode?: RequestMode) => {
      let answer: Promise<Response> | undefined;
      const req = new Request(`${ORIGIN}${path}`);
      if (mode) Object.defineProperty(req, 'mode', { value: mode });
      subFetch!({ request: req, respondWith: (response: Promise<Response>) => { answer = response; } });
      const text = await (await answer!).text();
      await new Promise((done) => setTimeout(done));
      return text;
    };

    expect(await request(`${base}worldcache/areas/manifest.json`)).toContain('nacka.aaaaaaaaaa.json');
    expect(await request(`${base}worldcache/areas/nacka.aaaaaaaaaa.json`)).toBe('A');
    expect(await request(base, 'navigate')).toBe('<html>shell</html>');

    subSite[`${base}worldcache/areas/manifest.json`] = '{"file":"nacka.bbbbbbbbbb.json"}';
    subSite[`${base}worldcache/areas/nacka.bbbbbbbbbb.json`] = 'B';
    await request(`${base}worldcache/areas/manifest.json`);
    expect(subStored.has(`${base}worldcache/areas/nacka.aaaaaaaaaa.json`)).toBe(false);

    subOffline = true;
    expect(await request(base, 'navigate')).toBe('<html>shell</html>');
  });
});
