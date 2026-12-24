/*
 * The service worker that makes Terminal Velocity installable and lets an installed copy open
 * without a network. Deliberately small:
 *
 * - Hashed build output under /assets/ never changes behind its name, so it is served
 *   from the cache once fetched (cache-first).
 * - Committed world tiles, elevation tiles, and precomputed area snapshots under
 *   /worldcache/ are served cache-first from a dedicated cache so cold reloads and
 *   offline launches skip the network, while manifests stay network-first with cache
 *   fallback. A fresh manifest is also what retires cached files (see dropRetired):
 *   cache-first never asks again on its own, so a file rebuilt under the same name would
 *   otherwise stay the copy a returning player first loaded. Non-OK (404) responses are
 *   never cached, so tiles outside the committed areas still fall through cleanly.
 * - The page itself is network-first, so a new deployment is picked up on the next
 *   launch, falling back to the last copy when offline.
 *
 * Bump SHELL_CACHE or WORLD_CACHE to drop stale responses on activation.
 */
const SHELL_CACHE = 'terminalvelocity-shell-v2';
const WORLD_CACHE = 'terminalvelocity-worldcache-v1';
const KEEP_CACHES = new Set([SHELL_CACHE, WORLD_CACHE]);
// Derive the app's base path from where the worker itself is registered (`/` on Vercel,
// `/<repo>/` on GitHub Pages) so one static sw.js works at any subpath.
const BASE = new URL('./', self.registration?.scope ?? self.location?.href ?? `${self.location.origin}/`).pathname;
const ASSETS_PREFIX = `${BASE}assets/`;
const WORLD_PREFIX = `${BASE}worldcache/`;
const WORLD_TILES = `${WORLD_PREFIX}tiles/`;
const WORLD_ELEVATION = `${WORLD_PREFIX}elevation/`;
const WORLD_AREAS = `${WORLD_PREFIX}areas/`;
const SHELL = [BASE, `${BASE}manifest.webmanifest`, `${BASE}favicon.ico`, `${BASE}icon-192.png`, `${BASE}icon-512.png`];

function isWorldCacheAsset(pathname) {
  return (
    pathname.startsWith(WORLD_TILES)
    || pathname.startsWith(WORLD_ELEVATION)
    || pathname.startsWith(WORLD_AREAS)
  ) && !pathname.endsWith('/manifest.json');
}

function isWorldCacheManifest(pathname) {
  return pathname.startsWith(WORLD_PREFIX) && pathname.endsWith('/manifest.json');
}

/**
 * Deletes what a freshly fetched manifest says is out of date, before the page can act on
 * that manifest. Area files carry a content hash, so one the manifest does not name is a
 * past deploy's (about 6 MB each). Tiles keep their z/x/y names whatever is in them, so a
 * manifest that changed, or was never seen, drops the folder; only `pnpm prefetch:world`
 * writes a new one, so that is rare.
 */
async function dropRetired(cache, pathname, manifestText) {
  const folder = pathname.slice(0, -'manifest.json'.length);
  let retired = (file) => !manifestText.includes(`"${file}"`);
  if (folder !== WORLD_AREAS) {
    const previous = await cache.match(pathname);
    if (previous && await previous.text() === manifestText) return;
    retired = () => true;
  }
  const requests = await cache.keys();
  await Promise.all(requests.map((request) => {
    const path = new URL(request.url).pathname;
    if (!path.startsWith(folder) || path === pathname) return undefined;
    return retired(path.slice(folder.length)) ? cache.delete(request) : undefined;
  }));
}

async function manifestNetworkFirst(request, pathname) {
  let response;
  try {
    response = await fetch(request);
  } catch {
    return (await caches.match(request)) ?? Response.error();
  }
  if (response.ok) {
    // A full or broken cache must not cost the page a manifest it has already received.
    try {
      const cache = await caches.open(WORLD_CACHE);
      await dropRetired(cache, pathname, await response.clone().text());
      await cache.put(request, response.clone());
    } catch (error) {
      console.warn('[terminalvelocity] world cache not refreshed', error);
    }
  }
  return response;
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => !KEEP_CACHES.has(key)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE).then((cache) => cache.put(BASE, copy));
          }
          return response;
        })
        .catch(() => caches.match(BASE).then((cached) => cached ?? Response.error())),
    );
    return;
  }

  if (isWorldCacheManifest(url.pathname)) {
    event.respondWith(manifestNetworkFirst(request, url.pathname));
    return;
  }

  if (isWorldCacheAsset(url.pathname)) {
    event.respondWith(
      caches.open(WORLD_CACHE).then((cache) => cache.match(request).then((cached) => {
        if (cached) return cached;
        // Revalidated, not taken from the browser's HTTP cache: that may still hold the
        // previous tile for a day, and a copy stored here is kept until a manifest changes.
        return fetch(request, { cache: 'no-cache' }).then((response) => {
          if (response.ok) {
            void cache.put(request, response.clone());
          }
          return response;
        });
      })),
    );
    return;
  }

  if (url.pathname.startsWith(ASSETS_PREFIX) || SHELL.includes(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => cached ?? fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          void caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })),
    );
  }
});
