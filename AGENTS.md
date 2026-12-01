# AGENTS.md

Guidance for AI coding agents working in the Onana repository.

Onana is a game in development, built with AI assistance: a Three.js open-world driving,
riding and walking game set in a procedurally dressed Stockholm generated from
OpenStreetMap vector tiles. It was split from the `nacka` repository on 2026-10-28,
keeping the world generation and the game and dropping the Author Studio.

This file is the canonical home of the working agreements and commands. Read
[`docs/README.md`](docs/README.md) next for the project map, the data-flow diagram and the
performance model, then [`docs/PROGRESS.md`](docs/PROGRESS.md) for what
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

- **Use pnpm.** This project is pnpm-only; `npm` and `yarn` are rejected by a
  `preinstall` guard. Run all scripts as `pnpm <script>`.
- **Branch or worktree before you work.** Feature branch, or `git worktree add` under
  `.worktrees/`, and merge back deliberately.
- **Write a session log.** After any nontrivial change, add an entry to `docs/logs/`
  using [`docs/logs/TEMPLATE.md`](docs/logs/TEMPLATE.md), and update `docs/PROGRESS.md` /
  the topic file in `docs/todo/` if the state of the project changed.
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
cache, rtk and Cloudflare credentials, and exits 1 only on the first four.

**Claude Code cloud sessions run this for you.** `.claude/hooks/session-start.sh` is a
SessionStart hook that runs `scripts/bootstrap.sh --agent` when `CLAUDE_CODE_REMOTE` is
set. Those containers usually ship a Chromium of another revision than the one this
repo's Playwright pins, which makes every e2e spec fail at launch; the hook then exports
`NACKA_E2E_CHROMIUM` for the session, pointing at the installed one, rather than
downloading another. Locally, the hook does nothing.

## Quick reference

```bash
pnpm dev                  # dev server on http://127.0.0.1:7777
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
pnpm perf:baseline        # frame-time capture against a running `pnpm dev`
pnpm prefetch:world       # refresh vendor/worldcache (offline vector and elevation tiles)
pnpm release:preview      # build and upload a preview version to Cloudflare
pnpm release              # build and deploy to https://onana.12ants.workers.dev
```

Vite and Vitest strip types without checking them, so a stale test fixture compiles and
runs; only `pnpm typecheck` catches it. `scripts/recent.sh` lists recently touched files.
The other helper scripts, and notes on running headless browsers, are in
[`docs/README.md`](docs/README.md#helper-scripts).

## Deploying

The game is served by a Cloudflare Worker named `onana` that has no code of its own,
only static assets: the build in `dist/`. [`wrangler.jsonc`](wrangler.jsonc) is its whole
configuration, and wrangler is a pinned dev dependency, so `pnpm exec wrangler` is the
version this file was written against. It is not a Cloudflare Pages project: wrangler 4
hands `wrangler pages ...` commands to Workers now.

**Merging to `main` deploys.** The Worker is connected to this repository through
Cloudflare Workers Builds, which builds every push (the `Workers Builds: onana` check on
a PR) and deploys `main` to production. Its build and deploy commands live in the
Cloudflare dashboard (Worker > Settings > Builds), not in the repo. The scripts below are
the manual path, for a deploy from a workstation or a preview of local changes.

- `pnpm build:release` runs `prefetch-world --offline --emit world` (precomputed
  `WorldData` for the shipped areas, from the committed tiles, into
  `vendor/worldcache/areas/`, git-ignored) and then `vite build`. `wrangler.jsonc`'s
  `build.command` runs it before every `wrangler deploy` and `wrangler versions upload`,
  wherever they run. So no build step has to be configured in the dashboard, and a
  stale `dist/` is never uploaded.
- Non-production branch builds create a Worker Preview with `npx wrangler preview`,
  which refuses to run without a `previews` block in `wrangler.jsonc` and, in CI, fails
  the build instead of offering to add one. Keep the block; it holds only the logs
  setting, since the Worker has no bindings for a Preview to point elsewhere.
- `pnpm release:preview` builds and uploads a new version without sending it any
  traffic, and prints its preview URL (`https://<version>-onana.12ants.workers.dev`).
  Use it to check a branch on the real hosting.
- `pnpm release` deploys it to everyone. Do it from `main`, if at all: Workers Builds
  does the same on every push there.

Credentials: `pnpm exec wrangler login` once on a workstation, or `CLOUDFLARE_API_TOKEN`
(with Workers Scripts edit) and `CLOUDFLARE_ACCOUNT_ID` in the environment for CI and agents.
`pnpm doctor` says which one it found.

`assets.not_found_handling` is `404-page` (`vendor/404.html`), deliberately not
single-page-application: the game has no client routes, and SPA fallback answers a tile
missing from `/worldcache/` with `index.html` and a 200, which the tile loader then tries
to decode instead of fetching the tile from the network.

## Layout

```
src/
  main.tsx, App.tsx      entry point and the DOM/HUD shell (renders no 3D)
  ui/                    components/, hooks/, styles/ - React overlays and HUD
  game/                  nackaRuntime.tsx (canvas, loop, streaming), config, input, settings
    camera/              camera modes, rigs, the cinematic director
    vehicles/            bus (model, routing, driver, lifecycle), car, horse, and the
                         spawnable sedan, helicopter and airplane (gta*.ts)
    player/              the pill (the walker, drawn as the boxman), ball and blob forms,
                         climbing, swimming, stamina and its save
    quests/              bonfire camp, phone, phone pickup
    combat/              enemies, weapons, health and damage to props and vehicles
    places/              the abandoned stations, shops and diners round the player, played in
  world/                 WorldData model, geo, threeWorld, buildScheduler, previewWorld
    providers/           vector tile fetch/decode (worker) and interpretation
    procedural/          deterministic rule resolver, sample world, presets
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
`WebGLRenderer` owned by `src/game/nackaRuntime.tsx`, which also owns the camera, the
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
  every ground query goes through adds under the relief. Landuse polygons extrude a few
  centimetres over it (a wood, ~1.1m) purely to have an edge and to keep duplicate
  polygons off each other's depth pixels; a polygon boundary is a data seam, not a feature
  of the ground, so raising these turns every park border into a cliff.
  `terrainHeightAtXZIndexed` is the single answer to "what is the ground level here";
  roads, trees, buildings and physics all use it. The grid is the Ground detail option's: 16 m
  (Coarse, Performance's and the default since 2026-11-29) or 8 m (`renderOptions.ts`'
  `groundCellSizeFor`). It belongs to the snapshot, so changing it loads the place again, and
  code reads the grid's own `cellSize`, never `ELEVATION_CELL_SIZE`. The landuse relief
  (Height differences) is off by default since the same day.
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
- **The flat world is still there.** With the Hills setting at 0 (the default from
  2026-11-07 to 2026-11-28, while the hilly world draws at about two thirds of the flat
  one's frame rate under software WebGL; Real again since), or when no elevation tile could
  be had, a snapshot has no elevation and every builder takes its old path;
  `pnpm perf:build` (which cannot decode WebP in Node) builds that world, and its
  fingerprint is how a change is checked to leave it alone. The game's default is the hilly
  world, so a change is looked at with Hills on Real as well.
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
  microtask after `createNackaRuntime` returns, so every setter writes into the mutable
  `control` object first and the scene replays it on ready.

## Testing notes

- `tests/` mirrors `src/`, and `pnpm typecheck` covers it, so fixtures must match the
  current types. Pure logic (routing, styling, geo, scheduling, facades) is
  unit tested without a WebGL context — keep new logic extractable that way.
- `tests/App.test.tsx` mocks `nackaRuntime` wholesale and drives its callbacks, so App
  tests never need a canvas.
- Playwright runs with software WebGL (swiftshader) and is slow. Its three projects exist
  only to isolate specs that are unstable when run together. Tag a spec `@lean` to put it
  in `pnpm test:lean`.
