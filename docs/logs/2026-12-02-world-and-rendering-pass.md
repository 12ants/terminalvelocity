# World and rendering pass: signals, knocked-over lights, terrain resolution, road/rail reach, door steps, and LOD parity

Date: 2026-12-02
Branch: `feat/world-and-rendering-pass` (merged to `main`)
Worktree: none (in place)

## Scope

Six world-generation and rendering improvements planned and implemented in dependency order:

1. Turn off lights from street lights, ad signs ("no" boards), and traffic signals when knocked over.
2. Implement traffic lights (vehicle and pedestrian heads, stop lines, bus obedience) at zebra crossings.
3. Increase the resolution of terrain heights.
4. Load longer roads and train tracks so bridges and rail lines are not cut off mid-span or mid-line.
5. Make sure doors on buildings (and enterable places) are reachable from the outside (with steps).
6. Match building LODs across the dithered crossfade so windows and roofs do not mismatch.

## 1. Extinguish knocked-over street lights, ad signs, and traffic signals (`lampLightMap.ts`, `streetLightMeshes.ts`, `lampHalos.ts`, `noSigns.ts`, `lightShadows.ts`, `trafficLights.ts`, `propLayer.ts`, `registerWorldProps.ts`, `threeWorld.ts`)

- Street lamps, "no" ad boards, and traffic/pedestrian signals previously left their lenses, halos, real spotlights, shadow decals, and baked `lampLightMap` pools lit after a crash or weapon strike. In addition, "no" boards were not registered as physics props and could not be knocked over.
- **Why incremental subtraction in `lampLightMap.ts`:** Re-splatting every lamp on impact would stall a frame during a collision. Instead, `lampLightMap` keeps the baked grid and `removeLampLightSource` subtracts only the knocked-over source's disc in O(radius^2) texels before flagging `texture.needsUpdate = true`. Crucially, `lampCoverageRadius` stays computed from all placed lamps (including broken ones) so knocking down lamps along a street leaves the street dark rather than dropping coverage and falling back to the flat ambient night fill.
- **Why stable prop IDs across rebuilds:** `brokenLightIds` in `threeWorld.ts` stores each knocked-over prop's coordinate-based `placedIds(...)` identifier and replays `setLit(index, false)` and excludes its light sources whenever a subsequent street layer swaps in. `propLayer.ts` fires `onDislodge(propId)` from `dislodgeProp` (shared by vehicle impacts and combat damage) so both crash paths funnel through `ThreeWorld.extinguishProp`.
- "No" boards now register colliders and split into base and glowing screen pieces (`noSignColliders`, `noSignPieces`, `noSignProps`) matching the street-light knockdown contract.

## 2. Traffic lights at zebra crossings (`trafficLights.ts`, `roadMarkings.ts`, `busCorridor.ts`, `threeWorld.ts`, `propProfiles.ts`, `registerWorldProps.ts`)

- Mid-block zebra crossings (`crossingWarrantsSignals`) on arterial and multi-lane streets now receive paired 3-aspect vehicle heads, 2-aspect kerbed pedestrian red/green heads, and painted stop lines (`findCrossingSignalsJob`, `createPedestrianSignals`, `buildStopLinesGeometry`).
- **Why a dedicated 34 s crossing phase on the shared clock:** Keeping `SIGNAL_CYCLE_SECONDS = 34` (18 s vehicle green, 3 s amber, 2 s all-red, 8 s pedestrian walk, 3 s clearance) lets crossing heads run as a pure function of `setAnimationTime` with zero per-frame state accumulation, and lets `busCorridor.ts` (`crossingSignalsAlongRoute`) reuse the exact same deterministic clock so buses brake and wait cleanly at red zebra crossings.
- Crossings within `CROSSING_JUNCTION_EXCLUSION` of an existing signalised junction or within `MIN_CROSSING_SIGNAL_SPACING` of another signalised crossing are skipped so junctions do not double-stack poles. Pedestrian poles register as knockable props and extinguish when hit.

## 3. Nested multi-resolution terrain heights (`elevation.ts`, `elevationSource.ts`, `groundMesh.ts`, `latticeDrape.ts`, `terrainGeometry.ts`, `roadElevationProfile.ts`, `renderOptions.ts`, `GraphicsOptions.tsx`)

- **Why a conformal two-tier nested grid instead of a uniform 2-4 m grid:** Cutting the entire 3.2 km snapshot at 2 m or 4 m explodes ground, road, and landuse vertex counts and build time. `WorldElevation` now pairs an outer grid covering the snapshot with an optional aligned `inner` patch around the anchor (`innerElevationLattice`), where `constrainInnerSeam` pins every inner boundary vertex onto the outer edge's linear interpolation so there are zero T-junctions or hairline cracks between tiers.
- `groundMesh.ts`, `latticeDrape.ts`, and `terrainGeometry.ts` split triangles along the active tier's cell edges so roads, pavements, parks, and water stay strictly parallel to the terrain mesh across both tiers.
- `elevationSource.ts` fetches Mapterhorn z14/z15 tiles for Fine/Ultra with a session-scoped 404 negative cache (`missingTiles`) and parent-tile fallback down to z13 where high-res LiDAR is absent, plus zoom-appropriate smoothing (`elevationSmoothingPasses`: 2 passes at z13, 1 at z14, 0 at z15).
- **Keeping default first load offline:** `Ground detail` maps `coarse` (Performance default) to an 8/16 m nested grid (`ELEVATION_COARSE_INNER_REACH = 160 m`) sampled from shipped z13 tiles (`innerZoom: 13`, ~4.9 m/px at Stockholm), `fine` (Balanced) to 4/8 m z14 (`ELEVATION_INNER_REACH = 384 m`), and `ultra` (High) to 2/8 m z15 (`ELEVATION_ULTRA_INNER_REACH = 256 m`). `elevationSource.ts` also reads `/worldcache/elevation/manifest.json` once per session to skip local 404 probes for uncached tiles.

## 4. Longer roads, bridges, and train tracks (`structureReach.ts`, `roadDatum.ts`, `railGeometry.ts`, `trainNetwork.ts`, `maplibreNormalize.ts`, `threeWorld.ts`)

- Vector tiles split roads and railways at z14 tile edges (~1.25 km at Stockholm), so distance-clipping individual ways sliced bridges mid-water and terminated rail runs well inside the fetched snapshot.
- `structureReach.ts` adds `extendConnectedBridgeChainsJob` (extending connected `bridge` / `layer > 0` ways plus their abutting ground ramps up to `BRIDGE_CHAIN_EXTENSION_METERS = 600 m` past draw reach) and `extendConnectedRailChainsJob` (closing connected railway corridors up to `RAIL_CHAIN_REACH_METERS = 2,200 m`).
- `roadDatum.ts` extends bridge abutment search across connected bridge spans so elevated decks do not drop onto water at tile seams, and `threeWorld.ts` feeds a wider `PROFILE_PAD_METERS` context into road elevation profiling so edge bridges still see crossing streets under them.
- `effectiveRoadDrawReach()` scales with active fog opaque depth plus restream drift (capped at `1,600 m` inside `groundMesh`'s fine reach), keeping short-fog Performance builds out of fog-hidden draping while giving Balanced and High full horizon continuity.
- Trams render full-length embedded rails in the surface pass (`buildRailsInto`), bedded lines extend steel rails past sleepers (`railReach` in `buildRailDetailInto`), and `trainNetwork.ts` chains tracks across the full loaded snapshot without truncating train runs at `buildingDistance`.

## 5. Reachable building and place doors (`doorstep.ts`, `facadeRecords.ts`, `facadeRenderer.ts`, `plinths.ts`, `walkableIndex.ts`, `placeMesh.ts`, `placeLayer.ts`, `threeWorld.ts`, `nackaRuntime.tsx`)

- Several separate issues left doors unreachable: Performance skipped doorsteps under `effective.secondaryDetails`, drops steeper than 12 risers or tight kerbs dropped stoops altogether, downhill plinth skirts stood proud across lowered thresholds, elevated bridge decks could win `walkableIndex` door scoring, `doorstepSurfaceAt` could let an unreachable upper landing shadow lower steps, street props could spawn in front of doors, and enterable `WorldPlace` buildings on steep ground had raised floors with no exterior steps.
- `facadeRenderer.ts` now emits doorsteps whenever facades are enabled (including Performance). `doorstep.ts` adds parallel-to-facade `DogLegFlight` stairs (`MAX_DOG_LEG_STEPS`) when straight outward clearance is blocked by a carriageway/neighbour or exceeds straight `MAX_STOOP_STEPS`, while still refusing footprints whose outer corners fall inside an enclosing neighbour (`!footprint.slice(2).some(...)`).
- `plinths.ts` accepts `PlinthDoorCutout` spans and lowers proud plinth walls to the door threshold bottom across downhill openings. `walkableIndex.ts` filters out elevated road decks (`sampleRoadLift > 0.6 m`). `doorstepSurfaceAt` filters out treads above `feetY + DOORSTEP_STEP_REACH` before taking the highest reachable tread.
- `buildStreetInto` reserves doorway and stoop footprints (cached per `TerrainIndex` in `resolvedDoorCache`) in `PavementOccupancy` before placing signals, shelters, street lamps, furniture, or trees. `placeMesh.ts` (`placeExteriorSteps`) and `placeLayer.ts` generate exterior concrete steps and walkable `DoorstepSurface` treads for enterable stations, shops, and diners on sloped ground.

## 6. Matched building LODs across the dithered crossfade (`lodFade.ts`, `facadeOrnament.ts`, `facadeRecords.ts`, `buildingFacade.ts`, `buildingSkyline.ts`, `balconies.ts`, `facadeRenderer.ts`, `threeWorld.ts`)

- **Shared window grid and facade layout:** `solveBaseFacadeGrid` in `facadeRecords.ts` and `resolveBaseOrnamentAppearance` in `facadeOrnament.ts` are now shared by both near facades and `Simple` / `Matched` skylines (`simpleSkylineWalls`, `skylineWallsOf`), aligning window rows, bay counts, margins, `SKYLINE_LIT_COLOR` (`#FFD98A`), doors, ground slopes, plinths, cornices, and shopfronts across the 24 m fade band without exceeding WebGL2's 16-attribute limit (12 attributes) or 15 varying rows (14 rows, deriving `fogDepth = -vViewPosition.z`).
- **Seamless crossfade and edge-cell parity:**
  - `lodFade.ts` shifts its 4x4 Bayer matrix by `vec2(2.0, 1.0)` relative to `retroBayer4` so the PS2 retro pass does not bias near vs skyline pixels in opposite directions, and extends `withLodFade` with `#ifdef USE_INSTANCING` so foundations, doorsteps, canopies, skirts, awnings, and balconies dissolve alongside walls instead of popping.
  - `buildingFacade.ts` subtracts `WALL_OUTWARD_STANDOFF` from `vLodWorldXZ` so near walls and skyline boxes evaluate `distance(worldXZ, uLodCenter)` at the same footprint plane (eliminating pinhole slits at grazing angles), matches deterministic room brightness (`ROOM_VARIETY_GLSL`), and smoothly fades fine procedural ornament (`detailFade`) inside `uLodRadius - uLodBand`.
  - `buildingSkyline.ts` lifts flat roofs by `capLift` to close wall-top slits and adds reverse-wound underside soffits to pitched roofs.
  - `threeWorld.ts` tracks `contextCount` per skyline cell so near-edge cells upgrade once full facade records exist, clamps `nearLodRadius` to the first omitted cell whenever `MAX_VISIBLE_BUILDINGS` truncates the near tier, skips facade budget allocation for buildings wholly outside `nearBounds.radius + 2 m`, and enables directional `receiveShadow` on visible edge skyline cells on Balanced/High.

## Runtime streaming and post-teleport catch-up fixes (`worldBuildBudget.ts`, `nackaRuntime.tsx`, `threeWorld.ts`)

- Added `GroundSpeed.reset(x, z)` called in `applyTeleport` so a 150 m teleport over a slow SwiftShader frame (`dt ~ 0.8 s`, 187.5 m/s < `MAX_GROUND_SPEED` 400) is not misread as high-speed driving triggering a spurious look-ahead restream.
- In `threeWorld.ts`'s `pump()`, active scheduler jobs now receive their reserved share before `pumpMissingSkyline` can overrun the frame deadline on a forced collider-reach cell, and a missing local street layer inside already-built surfaces starts ahead of a queued full rebuild.
- Exposed `ThreeWorld.streetLayerCoversAnchor()` so `nackaRuntime.tsx` lends `FAST_WORLD_BUILD_BUDGET_MS` (10 ms, already excluded from `renderBudget` via `buildExtraMsRef`) right after a teleport or resume until the local street layer swaps in; under software WebGL this brought `e2e/tunnels.spec.ts:56` down from ~60 s to 46.6 s total.

## Trade-offs and things left undone

- **Coarse elevation stays z13 offline:** To keep first-load offline with zero Mapterhorn network calls (`e2e/load-path.spec.ts`), `coarse` uses shipped z13 tiles (~4.9 m/px) resampled onto an 8/16 m nested grid; switching `Ground detail` to Fine (4/8 m z14) or Ultra (2/8 m z15) fetches higher-zoom tiles on demand with IndexedDB persistence and z13 parent fallback.
- **No GPU hardware capture yet:** All frame-rate and shader checks were run under software WebGL (SwiftShader) and Node benchmarks; real-GPU timings for nested ground draping, skyline parity shader, and edge-cell shadows remain to be captured.
- **`tests/tooling/leanTestSuite.test.ts`:** Two pre-existing failures from `main` (`package.json` uses `npm run` instead of `pnpm run`) were left untouched as out of scope.

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm lint   # clean (0 errors, 0 warnings)
pnpm typecheck                                     # clean (0 errors)
pnpm build                                         # ok (380 modules, 4.08s)
pnpm test                                          # 286/287 files passed, 3419 passed, 3 skipped (2 pre-existing failures in tests/tooling/leanTestSuite.test.ts)
pnpm exec playwright test --grep @lean             # 9/9 passed (8.0m total: 6/6 in 5.4m + 3/3 tunnels in 2.6m)
```

`pnpm perf:build` (Nacka, 3 runs, flat ground):
- Loaded 1,661 buildings, 5,532 roads, 131 water, 1,949 parks, 2,057 objects in 979 ms.
- Build times: 6,367 / 4,369 / 3,984 ms over 4,676 / 4,674 / 4,674 slices (worst slice 71.7 / 61.6 / 43.1 ms); deterministic world fingerprint `02dfb173` across all 3 runs.
- Street rebuilds: 581 / 268 / 233 ms cold, 278 / 181 / 177 ms warm (worst slice 8.1-13.8 ms warm); deterministic street fingerprints `8265b05c`, `1136c2dc`, `a1a5230c`.
- Streamed world swap: world in at 3,078 / 2,099 / 2,189 ms, street in at 3,345 / 2,242 / 2,378 ms (3,552 slices, worst slice 36.2 ms warm).

## Follow-ups

- Capture real-GPU frame times (`pnpm perf:baseline -- --hardware`) across Coarse/Fine/Ultra ground detail and Matched/Simple skyline crossfade.
- Optionally add z14 elevation tiles for the shipped Stockholm start area to `vendor/worldcache/elevation/` via `pnpm prefetch:world` if offline Fine/Ultra testing is desired.
