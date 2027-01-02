# Loading, streaming and speed

Part of the [progress folder](README.md). 

## First-load spatial indexes

- `src/world/spatialGrid.ts`: one uniform XZ grid (`createSpatialGrid`, plus a
  `memoizedSpatialGrid` keyed by source-array identity) shared by every stage that used to
  answer a local question by walking a whole snapshot. Four such scans were quadratic in
  the size of a real fetch, and each ran between two of `buildScheduler`'s yields, so the
  scheduler could not break them up: the worst was a single 14-second build slice, which
  is what the game freezing on "Assembling streets, water and rooftops" actually was.
- Migrated onto it: `findRoadCrossings` (23.4 s → 0.21 s on the opening snapshot, same
  4 020 crossings in the same order), `roadClearance`'s `isPointOnAnyRoad` /
  `isPavementClear`, and `doorstep.ts`'s neighbour and water overlap tests. The seam-copy
  dedupe in `maplibreProvider` was bucketed by source feature id instead (4.7 s → 0.65 s
  for the whole normalize pass).
- Build slice sizes cut (`ROAD_CHUNK`/`AREA_CHUNK`/`FACADE_RECORD_CHUNK` to 8,
  `BUILDING_MESH_CHUNK` to 16) now that per-item cost is known; street lights clipped to
  the building draw distance like every other placement stage. Whole geometry build
  ~19.7 s → 3.6 s, worst single slice 14.3 s → 0.25 s.
- Not done: two placement stages (lamps, neon) are still one unyielded block each,
  ~180-250 ms (trees now yield; see Procedural generation above); the first world still commits atomically rather than in layers; the
  start location and the 2 800 m terrain fetch radius are unchanged. See
  `docs/logs/2026-08-05-first-load-spatial-indexes.md`.

## Load time (2026-10-25)

- A world build in Node is timed by `pnpm perf:build` (`scripts/bench-world-build.mjs`):
  committed tiles, the curtain's pump loop, the slice histogram and a fingerprint of
  everything built, so a speed-up can be shown not to change the world.
- `roadElevationAtPoint` reads a grid of surface quads (16 m cells, one index per margin, built
  as a sliced job right after the profiles) instead of every quad of every profile near the
  point. The railings' junction test, which asks it every 20 cm along every parapet, was half
  of a central-Stockholm build: 2 981 ms → ~460 ms at Sergels Torg. Physics's ground query
  uses the same index.
- Water polygons too large to file in the grid are box-rejected before their ring test, in
  `isInAnyWater` and in the doorstep overlap test (`boundsOverlap` in `spatialGrid.ts`).
- Footpaths, junction patches and railing geometry stop at the building distance plus the
  520 m streaming drift (`ANCHOR_DRIFT`, 920 m with the PS2 look), the reach the scattered
  trees already had; roads and water still draw to 1 200 m. Sergels Torg: 3 857 → 3 094 roads.
- Facade records are cached per snapshot and terrain index, so a visibility rebuild no longer
  solves every visible building's facade again (Gamla Stan: median rebuild 17.5 → 9.5 ms).
  Doorsteps are tested against every building in the snapshot, not just the visible ones.
- Shaders: the bus hides a `bus:body` group and puts its lights out instead of hiding itself
  (`setBusShown`), so its lights never change the light count every lit program is keyed on;
  each staged layer of a build is handed to `renderer.compile` before the swap
  (`ThreeWorld.setShaderWarmup`); and a warm-up world (`shaderWarmup.ts`) is compiled while
  the tiles load and kept for the session. At the start location, programs linked after the
  curtain went from 19 of 29 to none.
- Builds measured in Node, cold run first: Sergels Torg 6.4 s → 2.6 s (warm 6.0 → 1.8 s),
  Gamla Stan 4.8 → 1.9 s, Sickla 2.5 → 1.5 s, Ryssbergen South 1.9 → 1.3 s. See
  `docs/performance/2026-10-25-load-time.md` and `docs/logs/2026-10-25-load-time.md`.

## Load time (2026-11-08)

- The precomputed start area (`nacka.json`) is built with the runtime's
  `WORLD_DATA_RADIUS`: it had shipped with 319 of the 1 661 buildings dev builds there,
  under a key that said otherwise. Written compact, 12.2 MB became 5.8 MB.
- The hashed build is cached for a year (now the `headers` in `vercel.json`). Vector tiles
  were sent as `application/x-protobuf`, which Vercel does not compress; since 2026-12-22
  they are `application/octet-stream`, which it does.
- The blob model loads only when the blob form is on. There is no Draco decoder: every
  compressed model is a meshopt one (`scripts/compress-models.mjs`).
- Committed tiles load without waiting on openfreemap's TileJSON; the tile manifest is
  written from the tiles on disk and is what decides whether a tile is asked for locally.
- At Hills Flat a load fetches and resamples no elevation;
  turning Hills up reloads the place with its ground.
- react-three-fiber has its own vendor chunk (the main chunk is 748 KB, was 903 KB).
- The first load's stages are User Timing marks (`terminalvelocity:load:*`).
- A cold production load fetched 10.0 MB before the curtain lifted, against 18.1 MB
  before. See `docs/performance/2026-11-08-load-and-frame-guide.md` and
  `docs/logs/2026-11-08-load-optimisations.md`.

## Streaming at speed (2026-11-09)

- The world keeps up with the car's boost. A street-layer rebuild costs a third to a half of
  what it did (82-256 ms of CPU at Nacka, was 257-454): each way's pavement is planned once
  per snapshot (`PavementPlanCache`), the water test walks only the shoreline edges at the
  probe's level (`ringIndex.ts`), and the point-on-road test has a finer grid.
- A streamed snapshot no longer cancels the build in flight (`RebuildOptions.queue`), and
  goes in before its street layer, under the old one; a first load or a teleport builds it
  all before it goes in, as before.
- The builder's share of a frame rises from 4 ms at town speeds to 10 ms from 60 m/s
  (`worldBuildBudget.ts`), off the anchor's own speed, and the render budget does not count
  it. A fast player's street layer is built up to 240 m ahead, and starts as soon as the
  scheduler is free.
- `pnpm perf:drive` simulates a drive at a speed in Node: at 150 m/s a snapshot goes in
  1.1 s after it is asked for (was 3.3 s) and the street layer never falls out of reach
  (was 56% of frames).

## Performance by default (2026-11-29)

- The default quality is Performance; a Balanced stored under the old default is moved onto
  it once (`RENDER_OPTIONS_REVISION` 2). Balanced and High draw as they did.
- Performance cuts the ground on a 16 m elevation grid (8 m at the others), lights the
  ground, landuse and pavements with Lambert, and sees 380 m (was 650 m). Changing the grid
  loads the place again, as Hills does.
- Nothing is drawn while a world loads under the curtain, and the programs a build compiles
  are finished a few at a time before the frame that first draws with them
  (`programPrimer.ts`).
- The boxman and the gta vehicles are meshopt and WebP (`scripts/compress-models.mjs`): 2.3 MB
  to 0.6 MB, the boxman, loaded at start, 757 KB to 318 KB.
- Headless, under SwiftShader, on the defaults: a frame went from 2.1 million triangles at 0.5-0.6 fps to 0.53 million at about 2.3 fps,
  and the curtain lifted at 8-12 s instead of 22-26 s.
- The quality tiers are presets over graphics options of their own (Settings > Graphics):
  Lighting, Lamp light, Shadows (off, baked, live) and their detail, Draw and Detail distance,
  Ground detail, Props (street furniture density) and Resolution. Changing one shows Custom.
- The landuse relief (Height differences) is off by default, over the real ground; a relief
  stored under the old default is moved off once. The grass was switched off
  until 2026-12-27.

## Distant buildings and fast driving (2026-11-29)

- The skyline draws each building with its own facade's window grid, frames, glass, lit
  window and shop band (Distant buildings: Matched, or Simple's generic grid), lit as the
  facades are. Over a 24 m band at the near tier's edge the two dissolve into each other
  by an ordered dither rather than swapping whole cells (`lodFade.ts`). How much of the
  detail distance is drawn in full is the Full facades option (Near, Medium, Far).
- Without the surface patterns (Performance's default), the landuse is a mesh per 384 m
  tile and material variant, the colour in the vertices: Nacka's first world went from
  485 landuse meshes and 477 materials to 44 meshes and one.
- The world keeps ahead of a fast driver. A fast player's roads and landuse are built
  round a point up to 650 m ahead of them. Each snapshot is fetched there and preloaded
  in time, while the last one still builds. A streamed world goes in under whatever
  street layer is up. The builder takes up to 14 ms of a frame at 150 m/s. A streamed
  world's buffers go up over the frames before it swaps in.
- On a straight drive from Nacka to Sergels torg in real time over real ground
  (`pnpm perf:stream`), the end of the roads was in sight in 5% of frames at 150 m/s
  (was 49%), 0-1% at 100 m/s (was 34%) and none at 60 m/s (was 7%). The dense city centre
  still outruns the builder at 100 m/s and over.

## Faster building rendering and lower facade LOD (2026-12-01)

- Missing visible skyline cells now build ahead of surface and street jobs in `pump()`,
  reading from the latest known snapshot (`queuedData ?? currentData`) and forcing at least
  one missing cell per pump within 200 m (covering `buildingLayer`'s 140 m collider reach),
  so newly entered areas show buildings within frames alongside their collision boxes rather
  than waiting 4-8 s behind surfaces and street builds. Per-snapshot and per-terrain caches
  use `WeakMap`s to avoid thrashing between queued and committed snapshots.
- Overlapping in-flight near-tier `rebuildBuildingsJob` builds are allowed to finish instead
  of cancelling on every 250 ms cell-boundary check. Near-tier roof and plinth materials are
  cached and shared across rebuilds (also fixing a bug where `disposeMeshesIn` disposed the
  shared `nearSkylineMaterial`).
- Overall facade LOD is reduced: `FACADE_DISTANCE_SHARE` tightened to `0.15 / 0.24 / 0.4`,
  `facadeInstances` lowered to `600 / 2,200 / 4,000`, `MAX_VISIBLE_BUILDINGS` lowered to
  `600`, Performance defaults moved to `facadeDistance: 'near'` and
  `distantBuildings: 'simple'` (`RENDER_OPTIONS_REVISION = 4`), `FACADE_FRAGMENT_SHADER`
  distance-culls fine procedural ornament past 55 m (and skips noise lookups on unlit
  windows), and 3D secondary details cap awnings at 48 within 160 m. (Undone 2026-12-27, below.)

## One level of detail for the city in sight (2026-12-27)

- Full facades Medium, the default, draws every building in full out to the PS2 look's skyline
  (320 m, 380 until the evening of the same day), where it was 90 m, and the automatic quality no longer pulls that in. Nothing
  dissolves into anything in view; the skyline is left for what stands in the haze between two
  builds of the layer, for ground just streamed in, and for Near. The layer is built again each
  64 m rather than at each cell's edge. Ornament on a wall goes by its size on screen.

## Lights and pavements sooner (2027-01-02)

- A load builds its street layer in two goes: as far as the lamps (pavements, traffic lights,
  shelters, lamps and their pools) right after the roads are in, the rest of it in its old place
  after the houses. Sergels torg: in at 2.7 s rather than 3.8 s, the whole load as long as before.
- While a streamed world's surfaces build, a street layer that falls due is built between their
  slices (`streetKeptUpJob`). At 50 m/s through town the player was past the last lamp in 38% of
  frames, and is now in none. See `docs/logs/2027-01-02-lights-and-pavements-sooner.md`.
