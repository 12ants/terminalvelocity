# AGENTS.md

Guidance for AI coding agents working in the Terminal Velocity repository.

Terminal Velocity (`terminalvelocity`) is a game in development, built with AI
assistance: a Three.js open-world driving, riding and walking game set in a procedurally
dressed Stockholm generated from OpenStreetMap vector tiles. It is deployed on Vercel.

This file is the canonical home of the working agreements and commands. Read
[`docs/README.md`](docs/README.md) next for the project map, the data-flow diagram and the
performance model, then [`docs/progress/`](docs/progress/README.md) for what
exists and [`docs/todo/`](docs/todo/README.md) for what does not, a file per topic.

## Approach

- Read existing files before writing. Don't re-read unless changed.
- Thorough in reasoning, concise in output.
- Skip files over 100KB unless required.
- No sycophantic openers or closing fluff.
- No emojis or em-dashes.
- Do not guess APIs, versions, flags, commit SHAs, or package names. Verify by reading
  code or docs before asserting.

## Working agreements

- **Use pnpm.** This project is pnpm-only (`pnpm-lock.yaml` is the one lockfile, and
  Vercel installs with it). Run all scripts as `pnpm <script>`.
- **Branch or worktree before you work.** Feature branch, or `git worktree add` under
  `.worktrees/`, and merge back deliberately.
- **A ready pull request merges itself at once, untested**, and `main` is production. Run
  `pnpm check` before you mark it ready, and keep it a draft until it is finished
  ([how](docs/README.md#continuous-integration)).
- **Write a session log.** After any nontrivial change, add an entry to `docs/logs/`
  using [`docs/logs/TEMPLATE.md`](docs/logs/TEMPLATE.md), and update the topic file in
  `docs/todo/` if the state of the project changed.
- **Write progress to separate files.** Each change that altered the state of the project
  gets a new file in `docs/progress/changes/`, named like its log; never append to one
  running file. See [`docs/progress/README.md`](docs/progress/README.md).
- **Keep comments to the "why."** Code should read clearly enough that comments aren't
  needed for "what": reserve them for non-obvious constraints, invariants, or the reason
  behind a workaround. The existing comments in `world/` and `game/` are the house style:
  they explain the failure mode a constant exists to prevent.
- **Put code where its layer is.** `world/` must not depend on `game/` for anything it
  needs to build the world (the one exception is the type-only `CameraMode` in
  `render/shadowLead.ts`); styling rules (facades, roofs, roads, signals) live in
  `world/`. `ui/` talks to the game only through the runtime's imperative API.
- **Imports:** `@/...` across folders, `./x` within a folder.
- **Run `pnpm check` and `pnpm test:lean` before claiming something is done.** Report the
  counts. `pnpm check` (lint, type-check, Vitest) is the fast loop while you work.
- **Ask before starting a long e2e run.** `pnpm test:e2e` and `pnpm test:all` take the
  better part of an hour under software WebGL; ask the user first, every time. A single
  spec, or the `@lean` slice, needs no ask.
- **Ask clarifying questions** when a request leaves open a choice that changes what gets
  built, rather than picking a default and reporting it afterwards.

## Setting up

```bash
scripts/bootstrap.sh      # fresh checkout -> working one; safe to re-run
pnpm doctor               # what is missing, and the command that fixes it
```

`bootstrap.sh` checks Node against `engines.node`, installs pnpm if there is none, runs
`pnpm install` only when `package.json`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` changed
since its last good install, and makes sure Playwright has a Chromium it can launch.
`pnpm doctor` changes nothing; it checks Node, pnpm, deps, the browser, the committed tile
cache and rtk, and exits 1 only on the first four.

**Claude Code cloud sessions run this for you.** `.claude/hooks/session-start.sh` is a
SessionStart hook that runs `scripts/bootstrap.sh --agent` when `CLAUDE_CODE_REMOTE` is
set. Those containers usually ship a Chromium of another revision than the one this
repo's Playwright pins, which makes every e2e spec fail at launch; the hook then exports
`TERMINALVELOCITY_E2E_CHROMIUM` for the session, pointing at the installed one, rather than
downloading another. Locally, the hook does nothing.

## Quick reference

```bash
pnpm dev                  # dev server on http://127.0.0.1:3000
pnpm check                # lint + typecheck + Vitest, the fast gate
pnpm test                 # Vitest unit/component tests
pnpm test:watch           # Vitest in watch mode
pnpm typecheck            # tsc --noEmit over src/, tests/ and e2e/
pnpm lint                 # ESLint
pnpm build                # production build (strips types, does not check them)
pnpm test:e2e             # every Playwright spec (most of an hour): ask first
pnpm test:lean            # check + the @lean Playwright smoke slice, the done gate
pnpm test:all             # check + test:e2e: ask first
pnpm screenshot [out] [ms] # headless screenshot of a running `pnpm dev`
pnpm perf:build           # headless world-build benchmark from the shipped tile cache
pnpm perf:drive           # simulated drive: does the world keep up at a speed (--speed m/s)
pnpm road:survey          # road heights at real places: steps, shortfalls, junctions off grade
pnpm perf:baseline        # frame-time capture against a running `pnpm dev`
pnpm prefetch:world       # refresh vendor/worldcache (offline vector and elevation tiles)
pnpm build:release        # what Vercel builds: precomputed map preset areas, then vite build
```

Vite and Vitest strip types without checking them, so a stale test fixture compiles and
runs; only `pnpm typecheck` catches it. `scripts/recent.sh` lists recently touched files.
The other helper scripts, and notes on running headless browsers, are in
[`docs/README.md`](docs/README.md#helper-scripts).

## Deploying

Vercel deploys the game as a static site from the GitHub repository: every push to `main`
is a production deployment, and no other branch or pull request is deployed. Nothing is deployed by hand, and no credentials are needed locally.
[`vercel.json`](vercel.json) holds the whole configuration:

- `buildCommand` is `pnpm run build:release`: `prefetch-world --offline --emit world`
  (precomputed `WorldData` for every map preset and graded ground for the six
  `TELEPORT_LOCATIONS`, from the committed tiles, with both start areas' surface planning
  done ahead, `scripts/lib/surfaceBake.mjs`, into `vendor/worldcache/areas/`,
  git-ignored) and then `vite build` into `dist/`. Run it
  locally to check what Vercel will build.
- `git.deploymentEnabled` turns off every branch but `main` (since 2026-12-24): previews
  used up the free plan's 100 deployments a day and the live game stopped updating. An
  Ignored Build Step would not do, as Vercel counts the builds it cancels. The pattern is
  `**` because `*` does not match a slash, which every `claude/...` branch has. Vercel
  reads the file from the pushed commit, so a branch older than this still deploys until
  it takes in `main`.
- `headers` keep the hashed `/assets/` immutable for a year and the committed tiles
  under `/worldcache/` for a day (only `pnpm prefetch:world` changes them). Vector tiles
  are sent as `application/octet-stream` because Vercel compresses that type and none of
  the protobuf ones (measured 2026-12-22). Files in `/worldcache/areas/` are named
  after their content (`<slug>.<hash>.json`, `<slug>.ground-<detail>.<hash>.bin`) and
  immutable for a year; the manifest naming them
  revalidates. Anything added there must be listed in that manifest: `prefetch-world` and
  `vendor/sw.js` both delete what it does not name.
- **No rewrites, deliberately.** The game has no client routes. A single-page-app
  fallback would answer a tile missing from `/worldcache/` with `index.html` and a 200,
  which the tile loader then tries to decode instead of fetching the tile from the
  network. Without a rewrite Vercel serves `vendor/404.html` (copied to `dist/404.html`)
  with a 404.

No Vercel analytics or Speed Insights and no external monitoring (Checkly was dropped) are
wired in.

## Layout

```
src/
  main.tsx, App.tsx      entry point and the DOM/HUD shell (renders no 3D)
  ui/                    components/, hooks/, styles/ - React overlays and HUD
  game/                  terminalVelocityRuntime.tsx (canvas, loop, streaming), config, input, settings
    camera/              camera modes, rigs, the cinematic director
    vehicles/            bus (model, routing, driver, lifecycle), car, horse, and the
                         spawnable sedan, helicopter and airplane (gta*.ts), and the
                         moored boats (boat*.ts)
    player/              the pill (the walker, drawn as the boxman), ball and blob forms,
                         climbing, swimming, stamina and its save
    wildlife/            gulls, deer and foxes
    quests/              bonfire camp, phone, phone pickup
    combat/              enemies, weapons, health and damage to props and vehicles
    places/              the abandoned stations, shops and diners round the player, played in
    multiplayer/         the room: Apinator client, interpolation, remote avatars (docs/multiplayer.md)
  world/                 WorldData model, geo, threeWorld, buildScheduler, previewWorld
    providers/           vector tile fetch/decode (worker) and interpretation
    procedural/          the sample world the shader warm-up draws, stable siting (not wired in yet)
    terrain/             ground height, water, vegetation, tree crowns
    roads/               road style, the road surface, markings, sidewalks, elevation,
                         bridge decks, signals, stops
    buildings/           facades, roofs, doors, neon, colliders
    props/               street furniture, lamps, mailboxes, pavement occupancy
    places/              which mapped stations, shops and diners can be walked into, and
                         their abandoned layouts and meshes
    render/              renderer setup, sky, time of day, shaders, shadows, materials
  physics/               the in-house rigid-body engine, character controller,
                         collision layers
  story/                 story schema, engine, runtime, and the JSON projects
  performance/           frame metrics and the performance capture bridge
  assets/models/         GLB assets
api/                     Vercel functions: realtime/auth.ts signs multiplayer room joins
                         speed-test/report.ts puts speed test reports in a gist
tests/                   Vitest, mirroring src/
e2e/                     Playwright specs
scripts/                 bootstrap and doctor, world prefetch, benchmarks, screenshots;
                         lib/ is unit tested
vendor/worldcache/       offline vector tiles and Mapterhorn elevation tiles, served as
                         Vite's publicDir
```

## Architecture in one screen

One Three.js scene (`src/world/threeWorld.ts`) renders everything. It is not a
Mapbox/MapLibre custom layer and does not run inside a map's render loop — it is a plain
`WebGLRenderer` owned by `src/game/terminalVelocityRuntime.tsx`, which also owns the camera, the
car/bus/player simulation (through `src/physics/`, the in-house engine), and
the render loop. React (`src/App.tsx`) is a DOM overlay; it renders no 3D.

One provider (`src/world/providers/`) supplies data, normalized into the `WorldData`
shape (`src/world/types.ts`) before `threeWorld.ts` sees it, so the renderer has no
source-specific logic. Within it, `vectorTileSource.ts` fetches tiles (index memo, LRU
cache, concurrency cap, partial-failure tolerance), a Web Worker decodes them, and
`maplibreProvider.ts` interprets them. A result too thin to play in is replaced by the
preview grid in `src/world/previewWorld.ts`.

## Things that bite

- **Units.** `src/world/geo.ts` converts lng/lat to local meters. Mixing the two is the
  most common bug in world-building code. Check units at every boundary.
- **`WORLD_ORIGIN` is the coordinate origin** (`src/game/worldOrigin.ts`), fixed for the
  page: `START_LOCATION` in Nacka anywhere in greater Stockholm, the place itself anywhere
  else. Convert lng/lat with `WORLD_ORIGIN`, never `START_LOCATION`. A jump beyond 50 km
  of it reloads onto a new origin rather than moving this one under the running world.
- **Build work must stay sliced.** `threeWorld` builds through a generator that
  `buildScheduler` advances for a millisecond budget per frame. A change that does heavy
  work between yields shows up directly as a dropped frame. Chunk sizes in `threeWorld`
  are tuned so one slice stays sub-millisecond.
- **Rebuilds are frequent.** Visibility is re-evaluated up to four times a second, so
  anything allocated per building per check is a real cost. Per-snapshot caches
  (`buildingMetricsFor`) exist for exactly this reason; do not reintroduce per-check
  centroid or bounding-sphere computation.
- **The ground is real elevation, and the landuse relief over it is deliberately
  shallow.** Each snapshot carries a grid resampled from Mapterhorn's terrain tiles
  (`WorldData.elevation`, `src/world/terrain/elevation.ts`), which the `TerrainIndex`
  every ground query goes through adds under the relief. Landuse polygons lie flush on
  it with the relief off (since 2026-12-15: `FLAT_BAND` in `terrain.ts` is zero, and the
  landuse materials' `LANDUSE_PULL` keeps them drawn over the ground mesh, and each over the
  polygons it overlaps by its level in `terrain/landuseLevels.ts`, always under the roads'
  `GROUND_SURFACE_PULL`); with the
  relief on they rise (a wood, ~1.1m). A polygon boundary is a data seam, not a feature
  of the ground, so raising these turns every park border into a cliff.
  `terrainHeightAtXZIndexed` is the single answer to "what is the ground level here";
  roads, trees, buildings and physics all use it. The grid is the Ground detail option's: one
  64 m grid (Low, Performance's, Balanced's and the default since 2026-12-09, each node the
  mean of the tile pixels in its cell) or nested 16/32, 8/16 or 4/8 m (`renderOptions.ts`'
  `groundGridSpecFor`). It belongs to the snapshot, so changing it loads the place again, and
  code reads the grid's own `cellSize`, never `ELEVATION_CELL_SIZE`. The landuse relief
  (Height differences) is off by default since 2026-11-29. A snapshot's ground is fetched,
  decoded, resampled and graded under its streets in the ground worker
  (`providers/snapshotGround.ts`, `ground.worker.ts`), or read whole from the release build's
  baked file at a named place (`providers/precomputedGround.ts`: Low, Coarse and Fine, and
  only on a match of origin, lattice and streets); the main thread only classes the
  streets (`terrain/gradedStreets.ts`), since that reads the renderer's road style tables.
- **Grade separation is measured over the ground, not over the sea.** The road profile
  builder's 6% ramps, deck lifts and crossing clearances are in the relief frame
  (`terrainRelief*` queries); each road's heights are then put over its datum
  (`roads/roadDatum.ts`): the ground under a street, a line between the ends of a bridge.
  Over real ground only a tunnel is dug below its grade; the terrain model already has
  the cuts.
- **Lay ground-hugging geometry with `drapeOnLatticeJob`, not per vertex.** Roads,
  pavements, landuse and anything else lying on the ground is cut along the elevation
  grid's own triangles so it is parallel to the ground mesh (`terrain/groundMesh.ts`);
  lifting each vertex by the ground under it missed it by up to 15cm between vertices.
- **The flat world is still there.** With the Hills setting at Flat (the default
  from 2026-11-07 to 2026-11-28, and for part of 2026-12-23), or when no elevation tile could
  be had, a snapshot has no elevation and every builder takes its old path;
  `pnpm perf:build` (which decodes no WebP) builds that world, and its
  fingerprint is how a change is checked to leave it alone. Hills on Real, or on OSM peaks
  (`terrain/taggedHeights.ts`: only the map's `ele` tags, over the flat world), stands on an
  elevation grid, so a change is looked at with Hills on Real, the default, as well.
- **Anything that animates in the world is a pure function of one clock**
  (`setAnimationTime`), never an accumulator. Traffic signals and neon flicker both work
  this way, which is what lets a rebuild, a pause or a dropped frame change nothing about
  what they show.
- **Facade shader materials are shared for the world's lifetime** and deliberately not
  disposed per rebuild. Disposing them forces a full shader recompile on every streamed
  world, which was one of two causes of streaming freezing the game.
- **R3F re-applies its own `shadows` prop on every `<Canvas>` re-render**, with no
  dependency array. Imperative `gl.shadowMap` mutations get silently reverted; drive it
  through the reactive `shadows` prop instead.
- **The runtime's setters can be called before the scene exists.** `<Canvas>` mounts a
  microtask after `createTerminalVelocityRuntime` returns, so every setter writes into the mutable
  `control` object first and the scene replays it on ready.

## Testing notes

- `tests/` mirrors `src/`, and `pnpm typecheck` covers it, so fixtures must match the
  current types. Pure logic (routing, styling, geo, scheduling, facades) is
  unit tested without a WebGL context — keep new logic extractable that way.
- `tests/App.test.tsx` mocks `terminalVelocityRuntime` wholesale and drives its callbacks, so App
  tests never need a canvas.
- Playwright runs with software WebGL (swiftshader) and is slow. Its three projects exist
  only to isolate specs that are unstable when run together. Tag a spec `@lean` to put it
  in `pnpm test:lean`.
