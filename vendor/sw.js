/*
 * The service worker that makes Terminal Velocity installable and lets an installed copy open
 * without a network. Deliberately small:
 *
 * - Hashed build output under /assets/ never changes behind its name, so it is served
 *   from the cache once fetched (cache-first).
 * - Committed world tiles, elevation tiles, and precomputed area snapshots under
 *   /worldcache/ are served cache-first from a dedicated cache so cold reloads and
 *   offline launches skip the network, while manifests stay network-first with cache
 *   fallback so refreshed builds are picked up immediately. Non-OK (404) responses are
 *   never cached, so tiles outside the committed areas still fall through cleanly.
 * - The page itself is network-first, so a new deployment is picked up on the next
 *   launch, falling back to the last copy when offline.
 *
 * Bump SHELL_CACHE or WORLD_CACHE to drop stale responses on activation.
 */
const SHELL_CACHE = 'terminalvelocity-shell-v2';
const WORLD_CACHE = 'terminalvelocity-worldcache-v1';
const KEEP_CACHES = new Set([SHELL_CACHE, WORLD_CACHE]);
const SHELL = ['/', '/manifest.webmanifest', '/favicon.ico', '/icon-192.png', '/icon-512.png'];

function isWorldCacheAsset(pathname) {
  return (
    pathname.startsWith('/worldcache/tiles/')
    || pathname.startsWith('/worldcache/elevation/')
    || pathname.startsWith('/worldcache/areas/')
  ) && !pathname.endsWith('/manifest.json');
}

function isWorldCacheManifest(pathname) {
  return pathname.startsWith('/worldcache/') && pathname.endsWith('/manifest.json');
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
            void caches.open(SHELL_CACHE).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(() => caches.match('/').then((cached) => cached ?? Response.error())),
    );
    return;
  }

  if (isWorldCacheManifest(url.pathname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(WORLD_CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached ?? Response.error())),
    );
    return;
  }

  if (isWorldCacheAsset(url.pathname)) {
    event.respondWith(
      caches.open(WORLD_CACHE).then((cache) => cache.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            void cache.put(request, response.clone());
          }
          return response;
        });
      })),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) {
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
