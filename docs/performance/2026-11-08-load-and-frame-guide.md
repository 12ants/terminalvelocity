# Making Terminal Velocity load faster and run smoother

Date: 2026-11-08. Each item says what the evidence is, whether it was **measured** (a number taken on 2026-11-08 from
the live deployment of the time, then a Cloudflare static-assets Worker, the committed files, or a run in this
repository) or **inferred** (read from the code, not timed), what to change, and how to
show the change worked.

The durable backlog stays in [`../todo/performance.md`](../todo/performance.md) and
[`../todo/loading-and-streaming.md`](../todo/loading-and-streaming.md). This guide ranks
what is there against what was found here and does not repeat its detail.

Hosting has since moved to Vercel (see "Deploying" in [`AGENTS.md`](../../AGENTS.md#deploying)):
the Cloudflare cache and compression figures below describe the old host and are worth
re-measuring on a Vercel deployment.

Two caveats that hold for everything below:

- **There is no hardware baseline.** Every frame-time figure in this repository so far
  was taken under SwiftShader (software WebGL), which compiles one shader program at a
  time and draws far slower than any GPU. Nothing that depends on frame time or shader
  link time can be ranked with confidence until `pnpm perf:baseline -- --hardware` has
  been run on a real GPU. Network and byte counts do not have this problem.
- **The `docs/performance/*` files that the performance backlog links** (`2026-08-04-baseline.md`,
  `2026-08-05-terrain-spatial-index.md`, `2026-09-04-road-elevation-slicing.md`,
  `2026-10-25-load-time.md`) were not carried over from an earlier repository. The links are dead; the numbers they
  quote survive only in `todo/performance.md`, `docs/progress/` and the git history.

## What has been done (2026-11-08)

The first round of Part 1 landed the same day, on `ccr-fe14f423-bgraj4`
(`docs/logs/2026-11-08-load-optimisations.md`). Each item below carries its status.

| Item | Status |
| --- | --- |
| Load-stage marks | done: `terminalvelocity:load:*` marks and an `terminalvelocity:load` measure (`src/performance/loadMarks.ts`) |
| 1. Cache headers | done: `vendor/_headers`; to confirm with `curl -sI` on the deployment |
| 2. Blob at startup | done |
| 3. Shrink the GLBs | **not done**: needs glTF-Transform or gltfpack, which this session could not fetch, and a visual check |
| 4. Compress the tiles | done 2026-12-22 as `application/octet-stream`: Vercel leaves `application/x-protobuf` uncompressed |
| 5. Precomputed area | done: the building radius bug fixed, written compact (12.2 MB to 5.8 MB, with all 1661 buildings) |
| 6. Tile index wait | done, and tiles the manifest does not list skip the local request |
| 7. Elevation at Hills 0 | done: skipped, and turning Hills up reloads the place with its ground |
| 8. Async shader linking | not done: needs a hardware capture to judge |
| 9. Split the main chunk | done for react-three-fiber (index 903 KB to 748 KB); the dev panels were too small to be worth a split |
| 10. Keep the world | not done |
| 11. Ad atlas | not done |

Measured against the build before this work, two production builds served by
`vite preview` on this container, four cold loads each under software WebGL: bytes
fetched before the curtain lifted went from 18.14 MB to 10.00 MB (uncompressed; preview
sends no encoding), requests from 63 to 46, and the curtain lifted in 5.5-6.2 s against
6.1-6.5 s, while the start world now carries five times the buildings it did. Over
localhost the bytes cost next to nothing, so the time saved on a real connection is
larger than this shows. Load marks from a dev run: `data` at 0.9 s after `start`, the
world `built` at 3.3 s.

Two things found on the way:

- **The tile manifest listed 69 of the 90 committed tiles.** `prefetch-world` wrote only
  the tiles of the run's own areas. It now writes the tiles on disk, and
  `tests/tooling/worldcacheManifest.test.ts` holds the two together.
- **In dev, a missing local tile came back as `index.html` with a 200**, which the
  decoder failed on without falling through to the network. Tiles the manifest does not
  list are no longer asked for locally, so this no longer happens.

## What a first visit loads, in order

```
GET /                                   index.html (network-first in the service worker)
  /assets/index-*.js         903 KB raw   316 KB br    the whole game and HUD, one chunk
  /assets/vendor-three-*.js  780 KB raw   201 KB br
  /assets/vendor-react-*.js  190 KB raw    59 KB br
  /assets/index-*.css         54 KB raw    12 KB br
App mounts: the title screen shows, and createTerminalVelocityRuntime starts behind it
  shader warm-up world compiled (gl.compile, synchronous, one slice per timer tick)
  boxman.glb                 757 KB, sent uncompressed
  blobCharacter.glb          310 KB, sent uncompressed  (blob form is switched off)
    + draco_wasm_wrapper.js   59 KB raw    12 KB br     (only for the blob)
    + draco_decoder.wasm     286 KB raw    83 KB br     (only for the blob)
  8 ad poster JPGs           594 KB in all, composited into one canvas atlas
  /worldcache/areas/manifest.json, then nacka.json   12.2 MB raw   1.42 MB br
    (or, anywhere but the start area: the openfreemap TileJSON, then each tile)
  Mapterhorn elevation tiles (local WebP first), decoded and resampled on the main thread
  normalize (tiles only), then threeWorld.replace sliced at 12 ms per timer tick
  each staged layer handed to renderer.compile before the swap
The curtain lifts.
maplibre-gl (1.03 MB raw, 275 KB br) loads only when a map overlay opens.
```

All sizes above are measured from the live deployment with `curl` (raw and with
`Accept-Encoding: br`) or from the committed files. Times are not: there is no
instrumentation that records when each stage starts and ends in a browser (see
[Measure first](#measure-first)).

## Measure first

Every recommendation below should be landed with a before and after number from one of
these. The first three already exist.

| What | Command | Measures |
| --- | --- | --- |
| World build in Node | `pnpm perf:build -- --location "<name>" --runs 3` | provider load and the sliced build from the committed tiles, the slice histogram, and a **fingerprint** of everything built. A speed-up that is meant to change nothing must leave the fingerprint alone. Flat world only (Node cannot decode WebP). |
| Frame time in a browser | `pnpm dev`, then `pnpm perf:baseline` (`--hardware` on a real GPU) | named capture scenarios: `initial-default` (the Performance tier, the default since 2026-11-29), `initial-balanced`, `opening-bus-stream` |
| In-game capture | `?perfCapture=1`, or the dev Perf panel | the same capture pipeline, by hand |
| Bytes on the wire | `curl -s -o /dev/null -w '%{size_download}\n' -H 'Accept-Encoding: br' <url>` | what a visitor actually downloads, per asset |
| Response headers | `curl -sI <url>` | `cache-control`, `content-type`, `content-encoding` |
| Bundle composition | `pnpm build` (Vite prints every chunk with its gzip size) | what each chunk weighs before and after a split |

**Add load-stage marks before optimising load time.** Nothing records when the stages
above begin and end. `performance.mark()` at: runtime created, warm-up done, area manifest
answered, world data resolved, elevation resolved, build done, curtain lifted; and
`performance.measure()` between them, read back by `perf:baseline` (and shown in the dev
Perf panel). Without it, a load-time change can only be judged by the bytes it saves,
not by the seconds. The capture schema (`PerformanceCaptureSnapshot`) needs a deliberate
`schemaVersion` bump to carry them, as `todo/performance.md` already notes for heap size.

**Baseline taken for this guide** (this container, 4 cores, 2026-11-08), to compare a
change against:

```
pnpm perf:build -- --runs 3          # start location (Nacka), flat world
  load 275ms  (decode + normalize from committed tiles; the precomputed area skips it)
  build 1: 1181ms, 2326 slices, worst 24.5ms, fingerprint eb8bfc37   (cold JIT)
  build 2:  917ms, 2326 slices, worst 12.9ms, fingerprint eb8bfc37
  build 3:  846ms, 2326 slices, worst  9.4ms, fingerprint eb8bfc37
pnpm build:release                   # chunk sizes, raw / gzip
  index-*.js          903.34 kB / 318.26 kB
  vendor-three-*.js   779.55 kB / 200.57 kB
  vendor-react-*.js   189.59 kB /  59.61 kB
  maplibre-gl-*.js  1,027.76 kB / 273.01 kB   (lazy)
```

Measure on a throttled connection and a mid-range phone profile too. The 12 MB parse and
the main-thread elevation resample are the kind of cost that is invisible on a desktop
and dominant on a phone.

## Part 1: load time

Ranked by expected gain against effort. The first five are small, self-contained changes;
the quickest of all is writing the precomputed area compact (item 5, one line).

### 1. Let browsers cache the hashed build (measured)

`/assets/*` is content-hashed by Vite, yet the Worker serves it with
`cache-control: public, max-age=0, must-revalidate` (same for `/worldcache/*` and `/`),
Cloudflare's default for static assets. The service worker answers `/assets/` from its
own cache once it is installed, but it registers only after the page's `load` event and
never covers `/worldcache/`. So a first visit, a visit after a deployment, and every
tile a walk touches each cost a revalidation round trip.

- Add `vendor/_headers` (it is Vite's `publicDir`, so it lands in `dist/`):
  `/assets/*` gets `Cache-Control: public, max-age=31536000, immutable`. Cloudflare
  documents `_headers` for Workers static assets
  (developers.cloudflare.com/workers/static-assets/headers/: up to 100 rules, and not
  applied to responses a Worker script generates, which this Worker has none of).
  Confirm with `curl -sI` against a preview (`pnpm release:preview`) before merging.
- `/worldcache/*` is not hashed, so give it a modest `max-age` (a day) rather than
  `immutable`, or put a version in its path when `prefetch-world` regenerates it.
- Verify: `curl -sI https://<preview>/assets/<file>.js` shows the new header.

### 2. Do not load the blob at startup (inferred from code, sizes measured)

`terminalVelocityRuntime.tsx:1783` calls `loadBlobModel()` on every mount, but the blob form is
switched off (`PLAYER_FORMS.blob === false`, `gameplayConfig.ts:68`). It is the only
Draco-compressed asset loaded at mount, so it alone pulls the Draco wrapper and decoder
WASM too. About 400 KB on the wire (310 KB GLB uncompressed, 12 KB + 83 KB brotli for the
decoder), plus a WASM compile, for a model nobody can see. The horse beside it is already
gated by `HORSE_ENABLED`; gate the blob by `PLAYER_FORMS.blob` the same way.

- Verify: the Network panel of a cold load shows no `blobCharacter-*.glb` and no
  `draco_*` request.
- The build emits two Draco decoders (`draco_decoder-*.wasm` 286 KB and 192 KB). Only
  one is fetched; check which import references the second before deleting anything.

### 3. Shrink the GLBs (measured)

`model/gltf-binary` is not on Cloudflare's list of compressed content types (the brotli
download equals the raw size), so every GLB goes over the wire at full size. A
Compression Rule could change that for the zone, but compressing the files themselves
works on any host and also shrinks what the GPU and the parser handle.

| Model | Raw | gzip -9 | Loaded |
| --- | --- | --- | --- |
| `gta/boxman.glb` | 757 KB | 270 KB | at mount (the walker) |
| `gta/car.glb` | 619 KB | 355 KB | on first spawn |
| `gta/heli.glb` | 477 KB | | on first spawn |
| `gta/airplane.glb` | 457 KB | | on first spawn |
| `blobCharacter.glb` | 310 KB | 127 KB | at mount (see 2) |

- `boxman.glb` has a 325 KB JSON chunk and 34 animations. Drop the clips the game never
  plays first; that is the cheapest byte saved.
- Then recompress offline with glTF-Transform or gltfpack: meshopt geometry and
  animation compression, and textures to WebP or KTX2 (`car.glb` is 300 KB of PNG). three
  r185 ships `examples/jsm/libs/meshopt_decoder.module.js`; wire it into the shared loader
  in `src/game/gltfLoaders.ts` with `GLTFLoader.setMeshoptDecoder`.
- Verify: the files in `src/assets/models/` shrink; `pnpm test:e2e` (the vehicle and
  boxman specs) still passes; a screenshot of the boxman and a spawned car looks the same.

### 4. Compress the vector tiles on the wire (measured)

`/worldcache/tiles/*.pbf` is served with no `content-type` and no `content-encoding`
(a 13 059-byte tile arrives as 13 059 bytes). The 90 committed tiles are 6.6 MB raw and
4.4 MB gzipped, a third saved. Two ways:

- Give them `Content-Type: application/x-protobuf` in `_headers`. That type is on
  Cloudflare's list of compressed content types
  (developers.cloudflare.com/speed/optimization/content/compression/;
  `application/vnd.mapbox-vector-tile` is not). Confirm on a preview with
  `curl -sI -H 'Accept-Encoding: br'` that a `content-encoding` comes back. Check too that
  the tile decoder still gets the bytes it expects: the browser undoes the transfer
  encoding before `arrayBuffer()`, so it should.
- Or store them gzipped in `vendor/worldcache` and decode with `DecompressionStream`
  before handing the buffer to the decode worker, which works on any host. The prefetch
  script and `bench-world-build.mjs`'s local fetch shim would need to match.

### 5. Make the precomputed area cheaper to parse (sizes measured, parse cost inferred)

At the start location the world comes from `/worldcache/areas/nacka.json`: 12.2 MB of
JSON, 1.42 MB brotli on the wire, read with `response.json()` on the main thread
(`areaManifestCache.ts:69`).

- **It is pretty-printed** (`scripts/prefetch-world.mjs:232` writes every JSON file with
  `JSON.stringify(value, null, 2)`). Written compact it is 5.27 MB instead of 12.2 MB;
  at brotli quality 11 that is 801 KB against 882 KB, and `JSON.parse` in Node on this
  container went from 40-47 ms to 31-35 ms. Cloudflare compresses on the fly at a lower
  quality (1.42 MB measured), so the wire saving there is likely larger. A one-line
  change for the `areas/` output; keep the manifests readable if anyone diffs them.
- **It holds a fifth of the buildings** (measured; a correctness bug, not a speed-up).
  `prefetch-world` loads the area with its own default building radius, 560 m
  (`scripts/lib/prefetchOptions.mjs:8`), but files it under the runtime's key, which says
  1300 m (`maplibre:18.176:59.310:1300:1500`). `nacka.json` has 319 buildings where
  `pnpm perf:build` at the same place builds from 1661; roads, water, parks and objects
  match exactly. So production's start world has the short building reach that the
  comment on `WORLD_DATA_RADIUS` (`src/game/config.ts`) says leaves buildings stopping a
  few blocks out, and any production-against-dev load comparison there is unfair. Fix it
  (default the option to `WORLD_DATA_RADIUS.buildings`, or put the radius in the key)
  before measuring this item; the file and its parse time grow somewhat when it is fixed.
- Coordinates are already at centimetres (rounding further saves under 10%).
- Time the parse in a browser too (a mark either side of `lookupPrecomputedArea`), on a
  phone profile, where it will be several times the Node figure.
- Bigger win: parse it in the existing decode worker, or emit a binary layout (typed
  arrays for every coordinate list) that transfers without a structured clone.
- The manifest and the area file are fetched one after the other; inlining the manifest
  (it has one entry) into the bundle, or preloading it, removes a round trip.
- Only the start area is shipped; every other start (the title map, a teleport, a save
  elsewhere) goes through the tiles below.

### 6. Do not wait for openfreemap before reading local tiles (inferred from code)

`fetchTileFeatures` awaits `resolveTileTemplate()` (`vectorTileSource.ts:187`), a
cross-origin fetch of `https://tiles.openfreemap.org/planet`, before it tries even the
committed `/worldcache/tiles/` copy. So the first load that does not hit the precomputed
area pays one cross-origin round trip before its first tile, and if openfreemap is slow
or unreachable (offline, an installed app on a train) the shipped tiles are not read at
all.

- Resolve the template lazily, only on a local miss.
- Use `vendor/worldcache/tiles/manifest.json` (it lists every shipped tile) to skip the
  local request for tiles that are not shipped. Today each of those is a same-origin 404
  (the Worker's `404-page`) before the network fetch.
- Verify: a Vitest case with a fetch mock that never answers the TileJSON still gets
  local tiles; `getTileSourceDiagnostics().networkFetches` stays 0 at a shipped location.

### 7. Skip elevation when Hills is 0 (inferred from code)

`resolveWorldData` (`terminalVelocityRuntime.tsx:1013`) starts `startSnapshotElevation` on every load
and the snapshot waits for it, then resamples it on the main thread in timer slices,
although the Hills setting (`TerrainSettings.elevation`) defaults to 0 and a 0 world
ignores the grid. The fetch runs alongside the map data, so the waste is mostly the
decode and resample, plus up to the elevation fetch's tail when it is slower than the
precomputed area.

- Pass the setting in and skip elevation at 0. Switching Hills on then needs a restream
  (the snapshot cache key would have to include it), which is the trade to weigh.
- Verify: `pnpm perf:build` fingerprint unchanged (it already builds the flat world);
  elevation diagnostics show no fetch at Hills 0.

### 8. Link shaders without blocking the page (inferred; needs a hardware capture)

The warm-up world and every staged layer are compiled with `gl.compile`
(`terminalVelocityRuntime.tsx:1924`, `:3586`), which links synchronously. three r185 has
`renderer.compileAsync(scene, camera, targetScene)` (`WebGLRenderer.js:1487`), which uses
`KHR_parallel_shader_compile` where the GPU offers it, so the title screen keeps
animating while programs link. Under SwiftShader it will look no better (it compiles one
program at a time); judge it only on hardware. `todo/performance.md` lists the two programs that
still link after the curtain (the boxman's and the shadow depth material's): add both to
the warm-up world.

### 9. Split the main chunk (measured size, split not yet profiled)

`index-*.js` is 903 KB raw, 316 KB brotli, and holds the game, the world builder and the
whole HUD. The runtime mounts at boot (it loads the world behind the title screen), so
splitting it off would not shorten the time to a playable world, only to the title's
first paint. What can go lazy without that trade-off: the dev-only panels
(`DevToolsPanel`, `DevPerfPanel`, `DevGameLogPanel`, `DevStatePanel`,
`WorldInspectorPanel`, `ModelLibrary`) and anything only a menu opens, the way `OverMap`
and `BusOverMap` already are. Run `pnpm build` before and after and compare the chunk
list Vite prints.

### 10. Keep the world for the next visit (already in TODO)

`todo/loading-and-streaming.md` has "Persist the tile cache to IndexedDB". A cheaper first step: let the
service worker answer `/worldcache/` cache-first under a versioned cache name (it sends
it straight to the network today, `vendor/sw.js`), so a second visit reads the area and
the tiles from disk. Bump the cache name whenever `prefetch-world` regenerates them.

### 11. Ship the ad atlas prebuilt (measured size, low priority)

Eight JPGs (594 KB) are fetched, decoded and drawn into a canvas atlas at runtime
(`adPosters.ts:75`). One prebuilt WebP atlas would be one request and probably under
half the bytes. Small; do it when touching the posters anyway.

## Part 2: frame time

The order in `todo/performance.md` stands; this is a summary of it with
what to do first.

1. **Record a hardware baseline.** `pnpm perf:baseline -- --hardware` on a real GPU, all
   three scenarios, committed as a dated file under `docs/performance/`. Until it exists,
   every item below is ranked from SwiftShader.
2. **Restream less often.** The world was replaced every ~5 s during play in an earlier
   capture (counted, not timed, so it holds on any renderer). Check replacements against
   the distance from the streaming anchor before touching the radii.
3. **Break up the slices that still overrun.** `orderRoadDrawing` for the largest bucket
   (11-25 ms), the water loop's cold first run (~68 ms), `indexRoads` (11-12 ms) and the
   deck quad index's filing are still single slices. `pnpm perf:build` prints the slice
   histogram; a fix must keep the fingerprint.
4. **Cull trees per cell for shadows.** Trees are one instanced batch per kind, so every
   tree is in every shadow pass. Per-cell batches, as the skyline has, let the shadow
   camera cull all but the nearest.
5. **Spread the GPU upload of a swapped-in world** over several frames instead of the
   first frame that draws it.
6. **The hilly ground** draws at about two thirds of the flat world's frame rate under
   SwiftShader, which is why Hills defaults to 0. Its 8 m ground grid is the place to
   look (a coarser grid far from the camera) once there is a hardware number.

The runtime knobs that already trade quality for speed (`renderOptions.ts` tiers,
`renderBudget.ts` adaptive scaling, `pixelRatioCap`) are the right place for any new
quality-versus-speed choice; do not add a parallel mechanism.

## Rules that keep a speed-up from breaking the game

These come from `AGENTS.md` and `CLAUDE.md` and are the usual ways a performance change
goes wrong here:

- Heavy work between two yields of the build generator is a dropped frame. Keep it sliced.
- Visibility is re-evaluated up to four times a second: use the per-snapshot caches,
  never per-check allocation.
- Facade shader materials are shared for the world's lifetime; disposing them per
  rebuild recompiles every shader on every stream.
- Spatial index keys are flat integers and must be range-checked before they are built.
- Anything that animates is a pure function of `setAnimationTime`.
- A build speed-up leaves the `pnpm perf:build` fingerprint unchanged, and `pnpm test:all`
  passes, before it is called done.
