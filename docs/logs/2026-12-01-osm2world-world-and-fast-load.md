# OSM2World-style world richness and fast-loading pipeline

Date: 2026-12-01
Branch: `feat/osm2world-world-and-fast-load` (merged to `main`)
Worktree: none (in place)

## Scope

Implement native OSM2World-style 3D visual richness directly over Onana's existing OpenFreeMap vector tiles and Mapterhorn elevation tiles, paired with persistent caching, an expanded off-main-thread Web Worker pool, and material-grouped near-roof batching:

1. Service worker worldcache caching + IndexedDB persistent tile cache + least-busy worker pool for tile decode, feature normalization, and precomputed area JSON parsing.
2. Material-grouped merged near roofs with per-triangle World Inspector records.
3. Outdoor OpenFreeMap POIs turned into instanced 3D street props and deterministic low-poly parked cars on parking areas.
4. Linear waterways (`waterway` layer) and OSM road surface materials (`transportation.surface`: cobblestone, wood/timber, unpaved gravel).
5. Richer OSM2World building geometry: elevated `minHeight` building parts with underside soffits and pass-under colliders, new roof shapes (`skillion`, `mansard`, `pyramidal`/church spires, `round` barrel vaults), and instanced rooftop details (chimneys, HVAC units, skylights, spire finials).
6. Sports pitch court/field markings and instanced goals, tennis nets, and basketball hoops.

## 1. Persistent caching and worker pool (`vendor/sw.js`, `tileDbCache.ts`, `vectorTileDecode*.ts`, `maplibreNormalize.ts`, `areaManifestCache.ts`)

- `vendor/sw.js` separates app-shell assets (`SHELL_CACHE = 'onana-shell-v2'`) from committed world data (`WORLD_CACHE = 'onana-worldcache-v1'`). `/worldcache/tiles/`, `/worldcache/elevation/`, and `/worldcache/areas/` (excluding `manifest.json`) are served cache-first so cold reloads and offline launches avoid network round-trips; `manifest.json` stays network-first with cache fallback; non-OK (`404`) responses are never cached so missing tiles still fall back cleanly to OpenFreeMap/Mapterhorn.
- `src/world/providers/tileDbCache.ts` persists live OpenFreeMap `.pbf` vector tiles (LRU cap 256) and Mapterhorn `.webp` elevation tiles (LRU cap 96) in IndexedDB (`onana-tile-cache`), degrading silently to a no-op when IndexedDB is unavailable or storage quota fails. `vectorTileSource.ts` and `elevationSource.ts` check IndexedDB on `/worldcache/` misses, persist network hits asynchronously (copying `.pbf` bytes before transferring to the worker), and report `idbHits` in diagnostics.
- Pure feature normalization was split out of `maplibreProvider.ts` into `src/world/providers/maplibreNormalize.ts` so the Web Worker bundle stays small (133 kB, no fetch/cache/Three.js code). `vectorTileDecodeClient.ts` now dispatches `decode`, `normalize` (with optional `clipArea`), and `parseAreaJson` across a least-busy Web Worker pool (default 2 workers in browsers; 1 when a custom `workerFactory` is passed in tests), with seamless main-thread fallbacks (`normalizeMapLibreFeaturesInSlices` and `JSON.parse`). `areaManifestCache.ts` transfers `/worldcache/areas/*.json` bytes to `parseAreaJson` when `Response.arrayBuffer` is available.

## 2. Material-grouped merged near roofs (`threeWorld.ts`)

- `buildBuildingsInto` previously created one `THREE.Mesh` (`world:roof:${building.id}`) per near building. Near roofs are now bucketed by `roofMaterialEntryFor(!!pitched, roofStyle).key` and merged via `mergeGeometriesJob` (singleton buckets skip copying, and `pitchedRoofGeometryAt` reuses cached `PitchedRoofData.positions` directly when `baseY === 0` while copying and translating when `baseY !== 0` so cached arrays are never mutated).
- Each merged `world:roof:${key}` mesh carries one `WorldInspectionRecord` per triangle in `userData[INSPECTION_USER_DATA_KEY]`, matching the merged-road and fallback-building contract already handled by `worldInspector.ts` (`recordForIntersection` and `highlightGeometryForIntersection`).

## 3. Outdoor OpenFreeMap POIs and parked cars (`maplibreNormalize.ts`, `osmProps.ts`, `pavementOccupancy.ts`, `registerWorldProps.ts`)

- Indoor POIs (`indoor === 1`) are filtered out during normalization; outdoor barrier, street amenity, landmark, recreation, worship, and parking POIs are mapped into `WorldData.objects` and deduplicated across adjacent tile buffers.
- `src/world/props/osmProps.ts` emits low-poly instanced meshes (1-3 draw calls per prop kind) for `bollard`, `cycle_barrier`/`gate`/`lift_gate`, `recycling`, `information`, `picnic_site`/`bbq`, `monument`, `playground`, `charging_station`, and `shelter`, and `placeParkedCars` / `createParkedCarInstances` places deterministic muted-palette parked sedans (capped at 96 near the anchor) inside `parking` / `garages` polygons and around outdoor `parking` POIs, keeping clear of roads, buildings, water, and `PavementOccupancy`.
- `pavementOccupancy.ts` adds `'parked-car'` to `OccupantKind` and registers footprints for the new outdoor POI props so street lamps and scattered trees keep clear of them. `registerWorldProps.ts` registers physics colliders for the new props and parked cars (using `-car.yaw` so physics boxes match Three.js Y-axis rotation).

## 4. Linear waterways and road surface materials (`vectorTileDecoder.ts`, `waterways.ts`, `roadStyle.ts`, `surfaceWays.ts`, `roadSurface.ts`, `threeWorld.ts`)

- `'waterway'` was added to `TILE_LAYERS` in `vectorTileDecoder.ts`; `maplibreNormalize.ts` normalizes non-tunnel `river`, `canal`, `stream`, `ditch`, and `drain` lines into `WorldData.waterways` with realistic default widths (`10 / 7 / 2.8 / 1.6 / 1.4 m`).
- `src/world/terrain/waterways.ts` builds one merged ribbon geometry (`buildWaterwaysGeometryJob`), excluding segments whose midpoints fall inside mapped `data.water` polygons (reusing the memoized `data.water` spatial grid) so river centerlines never z-fight with lake/river sheets. `threeWorld.ts` drapes it via `drapeOnLatticeJob` and renders `world:waterways` sharing the build's single `waterMaterial`.
- `WorldRoad.surface` preserves lowercase `transportation.surface`. `roadStyle.ts` classifies `cobble`, `wood` (routed to the existing timber `pier` plank style on paths), and `unpaved` (routed to gravel `path` on minor/service roads), adding `RoadStyleKey = 'cobble'` (`renderOrder: 41.5`) with an antialiased world-XZ granite sett shader (`uCobble`) that fades cleanly at distance. `roadSurface.ts` builds `SurfaceTile.cobble` polygons only on tiles that actually have cobbled ways while keeping them inside `closedCarriageway` so junctions and sidewalks stay seamless.

## 5. Richer OSM2World building geometry (`buildingParts.ts`, `buildingColliders.ts`, `buildingSkyline.ts`, `facadeRecords.ts`, `roofShape.ts`, `roofStyle.ts`, `roofVolumes.ts`, `rooftopDetails.ts`)

- **Elevated `minHeight` parts**: `maplibreNormalize.ts` extracts `min_height` / `render_min_height`; `buildingParts.ts` retains valid elevated parts (dropping only `hide_3d` outlines covered by parts and degenerate `< 1 m` slivers); `buildingColliders.ts` starts collider boxes at `baseY + minHeight` so players and vehicles pass underneath skybridges and overhangs; `facadeRecords.ts` skips doors on elevated parts (`minHeight >= 1.5`). Because `FACADE_FRAGMENT_SHADER` hardcodes `WALL_BASE_SINK = 4.0` and all 16 WebGL2 attribute slots are occupied, `threeWorld.ts` routes elevated `minHeight > 0` parts through `fallbacks` (`buildSkylineGeometry` with `nearSkylineMaterial`, no plinth), which starts walls cleanly at `baseY + minHeight` and emits a downward-facing underside soffit cap (`normal = (0, -1, 0)`).
- **New roof shapes**: `roofShape.ts`, `roofStyle.ts`, and `roofVolumes.ts` add `skillion` (monopitch), `mansard` (steep slate/copper lower skirt + hipped deck on mid-rise residential blocks), `pyramidal` (with tall copper-green or slate church spires on `church`/`chapel`/`cathedral` or `place_of_worship`-annotated footprints), and `round` (6-segment barrel vault on hangars/arenas/sports halls), preserving watertight cladding and accurate rise bounds/volumes for camera collision and roof climbing.
- **Instanced rooftop details**: `src/world/buildings/rooftopDetails.ts` deterministically places chimneys on pitched roofs, HVAC units and skylights inside inset flat roofs, and spire finials atop pyramidal church roofs, emitted in `buildBuildingsInto` as up to 4 `withLodFade` `InstancedMesh` batches (`world:rooftop:{chimneys,hvac,skylights,finials}`) within `FACADE_DETAIL_RADIUS` when `effective.secondaryDetails` is enabled (skipped on Performance).

## 6. Sports pitch markings and equipment (`sportsPitches.ts`, `threeWorld.ts`)

- `src/world/terrain/sportsPitches.ts` classifies rectangular `pitch` / `stadium` / `track` polygons (using nearby sports POIs or standard field dimensions) into `soccer`, `tennis`, `basketball`, and `track`.
- Emits one terrain-draped white court/field line geometry (`world:pitch-markings:lines`, draped via `drapeOnLatticeJob`) in `buildSurfacesInto`, and instanced soccer goals with translucent nets, tennis nets, and basketball hoops (`world:pitch-props`) within `effective.buildingDistance` in `buildStreetInto`.

## Trade-offs and things left undone

- Elevated `minHeight > 0` building parts render through the skyline window-grid fallback rather than the 16-attribute `FACADE_FRAGMENT_SHADER` so they have solid undersides and no 4 m `WALL_BASE_SINK` skirt without breaking WebGL2's 16-attribute cap.
- `tests/tooling/leanTestSuite.test.ts` still has its 2 pre-existing failures on `main` (`package.json` scripts use `npm run` instead of `pnpm run`); left untouched as out of scope.
- Benchmarks in Node (`perf:build`, `perf:stream`) exercise the main-thread fallback rather than the browser Web Worker pool; worker pool offload and IndexedDB/SW cache hits are verified by unit tests and browser `@lean` specs, and remain to be timed on a real GPU/browser profile.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm lint   # clean (0 errors, 0 warnings)
pnpm typecheck                                     # clean (0 errors)
pnpm build                                         # ok (dist/assets/vectorTileDecode.worker-*.js 133.37 kB)
pnpm test                                          # 283/284 files passed, 3365 passed, 3 skipped (2 pre-existing failures in tests/tooling/leanTestSuite.test.ts)
pnpm exec playwright test --grep @lean             # 9/9 passed (8.0m)
```

`pnpm perf:build` (Nacka, 3 runs, flat ground):
- Loaded 2,057 objects (60 built in start area); build times 5663 / 3977 / 3477 ms (baseline: 5558 / 3647 / 3375 ms); worst slice 62.7 / 52.8 / 45.9 ms; streamed world in 2478 / 1939 / 1860 ms (worst slice 18.9 ms warm); street rebuilds 241 / 154 / 144 ms (worst slice 9.7-15.7 ms); skyline 0 ms over 0 pumps; deterministic fingerprints across all 3 runs.
- Gamla Stan (`pnpm perf:build -- --location "Gamla Stan" --runs 1`): 19,103 objects loaded (581 built), 141 near buildings, 2,286 roads, street rebuilds 145-219 ms (worst slice 13.7-18.4 ms), streamed world in 5,819 ms.

`pnpm perf:stream -- --speed 60 --offline`:
- 13/13 restreams hit cache, 0% of frames past snapshot data reach, median frame 19.0 ms (baseline 18.7 ms), p95 37.4 ms (baseline 35.7 ms).

## Follow-ups

- Measure cold vs warm reload times and worker-pool offload on a hardware browser capture (`pnpm perf:baseline -- --hardware`).
- Consider per-building collider boxes for sports pitch goals if players interact closely with fields.
