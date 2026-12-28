# How this project is organized

This is the project map: where code lives, how data flows, and what each performance
budget protects. Working agreements and the command reference are in
[`AGENTS.md`](../AGENTS.md). [`progress/`](progress/README.md) is what has been built and
[`todo/`](todo/README.md), a file per topic, is what has not.

## Where things live

| Path | What it is |
| --- | --- |
| `src/main.tsx`, `src/App.tsx` | Entry point and the DOM/HUD shell. Owns no 3D. |
| `src/ui/components/`, `src/ui/hooks/`, `src/ui/styles/` | React overlays (loading curtain, teleport map, bus planner, inspector, phone, touch controls), small UI hooks, HUD CSS. |
| `src/game/` | The runtime (`terminalVelocityRuntime.tsx`: canvas, loop, world streaming), config, input, settings, reset, spawn. |
| `src/game/camera/` | Camera modes, rigs, follow camera, the cinematic director and opening. |
| `src/game/vehicles/` | The bus (model, routing over drawn roads, driver, lifecycle, suspension), car, horse, and the spawnable sedan, helicopter and airplane (`gta*.ts`). |
| `src/game/player/` | The pill (the code's name for the walker, drawn as the boxman), ball and blob forms, climbing, swimming, stamina and its save. |
| `src/game/wildlife/` | Gulls, deer and foxes: where they live, what they do, their shapes and the one mesh they are drawn in. |
| `src/game/quests/` | Story-linked places and items: bonfire camp, phone, phone pickup. |
| `src/game/combat/` | Enemies (bearmen that chase the walker; zombies, stalkers, wolves and hazmat men at night), weapons (crowbar, pistol, shotgun, AK-47, sniper rifle, RPG, grenades, chainsaw), health and the damage done to props and vehicles; `combatSystem.ts` is what the runtime ticks. |
| `src/game/places/` | The places round the player: built, made solid, and played in with E (`placeLayer.ts`, `placeState.ts`). |
| `src/world/` | The `WorldData` model, geo, spatial index, cache, the preview-grid fallback (`previewWorld.ts`), and `threeWorld.ts` (the scene builder) with `buildScheduler.ts`. |
| `src/world/providers/` | Data sources. `vectorTileSource.ts` fetches, a Web Worker decodes, `maplibreProvider.ts` interprets; `elevationSource.ts` fetches and decodes the Mapterhorn terrain tiles a snapshot stands on. |
| `src/world/procedural/` | The sample world the shader warm-up draws, and stable siting (not wired in yet). |
| `src/world/terrain/` | Real elevation (`elevation.ts`, Mapterhorn tiles resampled per snapshot), ground height (`terrainHeightAtXZIndexed`), the ground mesh and the lattice drape that lays everything else on it, the ground's colour (`groundTone.ts`) and the patterns over it and the landuse (`surfacePattern.ts`), the grass blades round the player (`grassTufts.ts`, from `grassField.ts` and `grassGround.ts`), water index, vegetation scatter, tree crowns. |
| `src/world/roads/` | Road style and inclusion, the one road surface the ways on the ground are joined into (`roadSurface.ts`, laid by `roadSurfaceMesh.ts`), its markings and sidewalks, ribbons for what stands on heights of its own, elevation and grade separation, bridge decks, platforms, traffic signals, bus stops. |
| `src/world/buildings/` | Facade layout and palette, roofs, doors and doorsteps, neon, facade renderer, colliders. |
| `src/world/props/` | Street furniture, street lights and halos, mailboxes, pavement occupancy. |
| `src/world/places/` | Places to walk into: which mapped stations, shops and diners become one (`placeSites.ts`), their abandoned layout (`placeLayout.ts`) and its meshes (`placeMesh.ts`). |
| `src/world/render/` | Renderer setup, render options and budget, sky, time of day, the wind (`wind.ts`), shaders, shadows, materials, retro look. |
| `src/physics/` | The in-house rigid bodies and solver (`world.ts`), character controller, building/prop/bridge collision layers. |
| `src/story/` | Versioned story schema, validator, parser, engine, runtime, and committed JSON projects. |
| `src/performance/` | Frame metrics and the opt-in performance capture bridge. |
| `src/assets/models/` | GLB assets (blob character, horse). |
| `tests/` | Vitest unit/component tests, mirroring `src/`. |
| `e2e/` | Playwright end-to-end specs. |
| `scripts/` | Dev helpers (see [Helper scripts](#helper-scripts)). `scripts/lib/` holds the prefetch and environment logic the tests cover. |
| `api/` | Vercel functions. `realtime/auth.ts` signs multiplayer room joins. See [`multiplayer.md`](multiplayer.md). |
| `vercel.json`, `vendor/404.html` | The Vercel deployment: a static Vite build with cache headers and no SPA rewrite. See "Deploying" in [`AGENTS.md`](../AGENTS.md#deploying). |
| `.claude/hooks/session-start.sh` | Runs `scripts/bootstrap.sh --agent` at the start of a Claude Code cloud session. |
| `vendor/worldcache/` | Offline vector tiles and Mapterhorn elevation tiles (`elevation/`), served as Vite's `publicDir`; refresh with `pnpm prefetch:world`. |
| `docs/progress/` | What exists: a file per area, and a file per change in `changes/`, each linking the log that built it. Never one running file; see `progress/README.md`. |
| `docs/todo/` | The backlog: what does not exist yet, a file per topic, indexed and ranked in `todo/README.md`. |
| `docs/logs/` | One entry per nontrivial change. Write one; see `logs/TEMPLATE.md`. |
| `docs/performance/` | Measured guides and baselines: what to change for speed, and the numbers behind it. |
| `docs/story/` | Story and content material for the game. Premise, notes, suggestions. |
| `docs/suggestions/` | Proposals from a read of the codebase (architecture, testing, performance), each with evidence and a priority. Indexed in [`suggestions/README.md`](suggestions/README.md). |
| `docs/sc1.jpg` .. `docs/sc4.jpg` | The README's four screenshots; regenerate them with `scripts/screenshots.sh`. |

## Dev bridges

Typed `window.__TERMINALVELOCITY_*__` globals the Playwright specs read and drive instead
of comparing pixels. All but the performance bridge are installed only under `?dev=1`
(`src/game/devMode.ts`), so a player never receives them.

| Global | Module | What it exposes |
| --- | --- | --- |
| `__TERMINALVELOCITY_BUS_RIDER__` | `src/game/vehicles/busRiderDebugBridge.ts` | The bus ride and the rider walking in it; board, teleport, stand up, send the bus off. |
| `__TERMINALVELOCITY_TUNNELS__` | `src/game/tunnelDebugBridge.ts` | The built tunnels, the ground physics stands on in them, the rail track drawn round the player. |
| `__TERMINALVELOCITY_TRAFFIC__` | `src/game/trafficDebugBridge.ts` | The parked cars spawned round the player. |
| `__TERMINALVELOCITY_PLACES__` | `src/game/places/placeDebugBridge.ts` | The snapshot's places and what E would do where the walker stands. |
| `__TERMINALVELOCITY_COMBAT__` | `src/game/combat/combatDebugBridge.ts` | The fight's state; spawns an enemy in front of the walker. |
| `__TERMINALVELOCITY_MULTIPLAYER__` | `src/game/multiplayer/multiplayerDebugBridge.ts` | Where this page draws the other players, and where it is itself. |
| `__TERMINALVELOCITY_PERFORMANCE__` | `src/performance/installPerformanceBridge.ts` | Frame metrics and capture automation; under `?perfCapture=1` rather than `?dev=1`. |

## Bundle splitting

`maplibre-gl` is only imported by the two map overlays (`src/ui/components/OverMap.tsx`,
`BusOverMap.tsx`), and `src/App.tsx` loads both through `React.lazy`, so the base game
bundle does not carry MapLibre. Keep any new MapLibre import behind the same lazy boundary.

## Continuous integration

**A ready pull request merges itself at once**, and so goes to production, without waiting
for a check. `.github/workflows/merge.yml` does it. It leaves alone a draft, a fork's, one
that conflicts with `main`, and one that changes `.github/workflows/`, which GitHub lets only
a person merge. Open a pull request as a draft to keep it from merging.

`.github/workflows/check.yml` runs `pnpm check` (lint, typecheck, Vitest) on `main` after
each merge or push. A failure there is already live, so run `pnpm check` before merging.

The Playwright suite is not in it: under software WebGL
it takes most of an hour. `pnpm test:coverage` writes a V8 coverage report to `coverage/`
on demand; it is kept out of `pnpm check` because instrumenting slows the fast loop.

`.github/workflows/pages.yml` builds `pnpm run build:release` with the Pages base path
(`VITE_BASE`) from `actions/configure-pages` and deploys `dist/` to GitHub Pages on pushes
to `main` and manual runs.

## The one-paragraph architecture

`src/game/terminalVelocityRuntime.tsx` owns a react-three-fiber `<Canvas>` and everything inside
it: the camera, the car/bus/player kinematics, the render loop, and the world-streaming
state machine. It exposes a plain imperative object (`TerminalVelocityRuntime`) to `App.tsx`, which
is a DOM overlay and renders no 3D at all. Under the runtime,
`src/world/threeWorld.ts` turns one `WorldData` snapshot into a scene graph. Data
arrives from a `WorldDataProvider` and is normalized into `WorldData`
(`src/world/types.ts`) before the renderer ever sees it, so the renderer has no
source-specific logic.

## Data flow, in order

```
provider.load(center, radius, signal, origin, corridor?)
  └─ vectorTileSource.fetchTiles          bytes: cached, concurrency-capped, failure-tolerant
  └─ vectorTileDecodeClient.normalize     in a worker: tiles -> WorldData, sent back in parts
       └─ mergeWithPreview                too little data -> the preview grid instead
  + startSnapshotElevation (alongside)    Mapterhorn tiles -> WorldData.elevation grid
       └─ worldDataCache                  keyed by quantized center, shared across callers
            └─ threeWorld.replace         sliced across frames by buildScheduler
                 └─ world.pump(budgetMs)  called once per frame from useFrame
```

Two things about this pipeline are easy to break and worth stating plainly:

- **Units.** `src/world/geo.ts` converts between lng/lat and local meters around
  `WORLD_ORIGIN`. Mixing the two is the most common bug in world-building code. Check
  units at every boundary.
- **The origin moves the world.** `WORLD_ORIGIN` in `src/game/worldOrigin.ts` is the origin
  of the local meter frame, chosen once per page: `START_LOCATION` (`src/game/config.ts`,
  in Nacka) anywhere within 50 km of it, otherwise the place the page was loaded to play.
  The flat frame is only good near its origin, so a jump further than that writes the
  place as a resume and reloads onto an origin there. Changing the origin changes what
  every `LocalPoint` means.

## Performance model

[`performance/2026-11-08-load-and-frame-guide.md`](performance/2026-11-08-load-and-frame-guide.md)
is the ranked guide to making the game load faster and run smoother: what a first visit
downloads, how to measure each stage, and what to change first.
[`performance/2026-12-06-benchmark-run.md`](performance/2026-12-06-benchmark-run.md) is
the latest numbers from every harness (build per location and tier, drive, stream,
bundle, browser), on a low-end CPU, with a comparison against 2026-12-01.
[`performance/2026-12-27-deep-dive-and-optimization-guide.md`](performance/2026-12-27-deep-dive-and-optimization-guide.md)
is the newest audit, of loading, building and drawing, with a ranked list; its table at the top
says what has been done.
[`performance/performance_threejs.md`](performance/performance_threejs.md) is general
reference rather than measurements of this game: 100 Three.js performance tips, an unedited
copy of <https://12ants.github.io/performance_threejs.md> taken 2026-12-27. It is written
for three.js r186 and leans on WebGPU, which this game does not use, so check a tip against
the installed version and the guides above first.

Four separate budgets, each with its own knob:

- **Frame time** — `buildScheduler` slices world construction so a rebuild never blocks a
  frame. `WORLD_BUILD_BUDGET_MS` (4ms) is the in-play budget;
  `CURTAIN_BUILD_BUDGET_MS` (12ms) drives the first build off a timer, not the render
  loop, while the loading curtain is up.
- **Self-animating world** — traffic signals and neon are driven by one call,
  `ThreeWorld.setAnimationTime(seconds)`, from a monotonic clock rather than a delta.
  Both are pure functions of that clock: nothing accumulates, a dropped frame changes
  nothing, and the signals repaint only the heads whose aspect actually changed.
- **Draw calls / instances** — `renderOptions.ts` resolves a quality tier into caps
  (facade instances, the near building and skyline distances, shadow map size). Near
  buildings are drawn in full; past them every building is part of the skyline, one
  merged mesh per 128m cell (`buildingSkyline.ts`), built a cell a slice once nothing
  else is building. `renderBudget.ts` scales the facade cap, the resolution and (to three
  quarters at most) the near distance down under sustained frame drops, and back up when
  the frame recovers; a change only marks the buildings layer for a sliced rebuild. The
  skyline, the street lights and the fog are never pulled in by it. The street layer
  (pavements, lamps and their baked light, signals, shelters, furniture, post boxes,
  signs, neon, trees, railings and piers) is rebuilt on its own the same way
  (`ThreeWorld.updateStreetDetail`), every 120 m or so the player travels, round a point
  ahead of them, so what is behind them is dropped; the ground, water and roads stay as the
  snapshot built them. Each time is about a third of a full rebuild's work.
- **Network** — `vectorTileSource.ts` memoizes the tile index for the session and keeps
  an LRU of decoded tiles bounded by total feature count, so consecutive stream updates
  (which are ~520m apart, against tiles over a kilometre wide) mostly hit cache.

## Helper scripts

- `scripts/bootstrap.sh` and `pnpm doctor` (`scripts/doctor.mjs`) — set up a checkout and
  check one; see "Setting up" in [`AGENTS.md`](../AGENTS.md#setting-up). Their pure parts
  are in `scripts/lib/environment.mjs`, tested in `tests/tooling/`.
- `scripts/recent.sh` — recently touched files ("what was I just working on").
- `pnpm screenshot [out.png] [ms]` (`scripts/screenshot.mjs`) — one ad-hoc headless
  screenshot of the running app. Requires `pnpm dev` first. `pnpm screenshot out.png 20000`
  waits 20s, roughly what the opening bus ride needs to be underway.
- `scripts/capture-screenshots.mjs` — captures `loading`, `bus-ride`, `bus-street` and
  `city` screenshots by actually playing the game. Requires `pnpm dev`. Each shot runs in
  its own browser session and can be re-run by name:
  `node scripts/capture-screenshots.mjs docs city` refreshes the one the README embeds.
- `pnpm perf:baseline` (`scripts/perf-baseline.mjs`) — named frame-time captures against
  a running `pnpm dev`; `--help` lists its options.
- `pnpm perf:build` (`scripts/bench-world-build.mjs`) — one world build in Node from the
  shipped tiles, timed and fingerprinted, then three street-layer legs and a streamed
  snapshot. No browser needed. `-- --shipped` builds the deployed start area on real ground
  instead, with and without the surfaces planned at deploy, and fails if the two differ.
- `pnpm perf:drive -- --speed <m/s>` (`scripts/bench-world-drive.mjs`) — a drive simulated
  frame by frame in Node: whether the world and the street layer keep up at that speed, and
  what the builder costs the frames. No browser needed.
- `pnpm road:survey -- [set|place|lng,lat ...]` (`scripts/road-survey.mjs`) — builds the
  world at real places on real ground in Node and measures the road profiles: steps between
  joined ways, junctions off grade, steep lifts, crossings short of clearance, buried ways.
  Sets are `named` (the default), `north`, `south`, `centre`, `outer`, `grid` and `all`;
  `--radius`, `--notes` and `--json <file>` tune it. Tiles it fetches and the elevation it
  decodes (in Chromium) are kept under `.cache/road-survey`, so a second run is offline.
  Compare a change against `main` with it before and after.

The screenshot scripts and the baseline default to `http://127.0.0.1:3000`, where
`pnpm dev` serves; set `TERMINALVELOCITY_URL` (or `--base-url` for the baseline) to point them
elsewhere.

Anything driving a headless browser (the screenshot scripts, `pnpm test:e2e`) runs with
software WebGL and is memory-hungry. Two notes from experience on a modest machine:

- Kill orphaned browsers before starting another run (`pkill -f chromium_headless_shell`).
  Several left over will silently starve the next one until it is killed mid-run.
- Do not judge simulation speed from a screenshot taken under load. `dt` is clamped to
  50ms, so a low frame rate makes the world run in slow motion by design — a bus that
  looks like it is crawling may simply have had two seconds of simulated time.
