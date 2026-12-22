# World data that updates after a deploy, and map tiles Vercel compresses

Date: 2026-12-22
Branch: `claude/project-thread-6nty1i` (open)
Worktree: none (in place)

## Scope

1. Improve load performance with Vercel's free services only, without changing its settings.
2. Verify, and fix if real, that returning players get stale `/worldcache/areas/` data.

## Stale areas

Real. `vendor/sw.js` answers `/worldcache/areas/` cache-first, and `nacka.json` is rebuilt on
every deploy under the same name, so the first copy a player loaded was the one they kept.
Reproduced in Chromium with two simulated deploys: after the second, both visits still got
the first deploy's file.

- Areas are written as `<slug>.<10 hex of sha256>.json` (`areaFileName`). The hash is of the
  content: two builds of one commit, and the live site's, are the same bytes, so a deploy
  that does not change an area does not cost a download. `vercel.json` makes that name shape
  immutable for a year; the manifest still revalidates.
- The worker drops cached area files a fresh manifest does not name. Bumping `WORLD_CACHE`
  instead would have fixed it once and thrown away everyone's tiles.
- Tiles had the same fault in waiting: fixed names, cached for good, stale after the next
  `pnpm prefetch:world`. A changed tile or elevation manifest now drops that folder. The
  worker fills its cache with `cache: 'no-cache'`, because the browser's HTTP cache may hold
  the previous tile for a day and the worker would then have kept that one.
- `prefetch-world` deletes area files its manifest does not name, or a local `dist/` would
  collect every version. Its Vite server no longer watches `vendor/worldcache`: a new file
  name there printed `ERR_CLOSED_SERVER` (harmless, exit 0) at the end of the build.

## Tile compression

Vercel compresses by content type. Tried on a preview deployment: `application/x-protobuf`
(what we sent), `application/protobuf`, `application/vnd.google.protobuf` and
`application/vnd.mapbox-vector-tile` are sent as they are; `application/octet-stream`,
`text/plain`, `application/wasm` and tar types get Brotli. `octet-stream` is the one that
is also true. The loader never reads a tile's content type.

## Empty landmark tiles

`/api/mapbox/landmarks` answered an empty tile with a 204, which Vercel's CDN does not store
(its cacheable statuses are 200, 404, 410 and redirects), so each request ran the function
and asked Mapbox. It is now an empty 200, cached for a day like a tile with content. The
client already treats a zero-byte body as empty.

## Measured

| | live before | preview after |
| --- | --- | --- |
| all 90 map tiles, on the wire | 6,613,564 B | 4,513,263 B (-32%) |
| the 6 tiles of a first visit | 349,253 B | 253,006 B (-28%) |
| start area, second visit | revalidated (304) | no request |
| start area after a deploy that changed it | old copy | new copy |
| empty landmark tile, repeated | MISS, 204 | HIT, 200 |

World load time in one headless run each (software WebGL): 11.0 s before, 12.0 s after on a
first visit, 6.5 s and 7.9 s on a second. No speed-up to claim: building the world dominates
and varies by more than these downloads take on a fast connection.

## Trade-offs and things left undone

- A 404 under a hashed name would also be cached for a year (Vercel applies the header to
  404s). It needs a manifest and a file from different deploys, seconds apart, and falls back
  to building from tiles.
- The first visit after a tile manifest changes downloads its tiles again.

## Verification

```
pnpm run check          # 0 lint errors, types clean, 344 files, 4071 passed, 3 skipped
playwright --grep @lean # 11 passed
pnpm run build:release  # ok
```

After those, only the prefetch script's watcher option changed; its tests, lint and the
release build were run again.

## Follow-ups

- Preload the areas manifest and the start area from `index.html`: the area is requested
  1.6-1.7 s into a first load, after the scripts have run.
