# Terminal Velocity

A game in development, built with AI assistance: a Three.js open-world driving, riding
and walking game in a Stockholm generated from OpenStreetMap vector tiles. One
`WebGLRenderer` scene renders the whole world; React is a DOM overlay that renders no 3D.
Deployed on Vercel from this repository (`vercel.json`).

[`AGENTS.md`](AGENTS.md) is the long form of everything below, including the source
layout, and is worth reading in full before a first change.
[`docs/README.md`](docs/README.md) is the project map, [`docs/PROGRESS.md`](docs/PROGRESS.md)
is what exists, [`docs/todo/`](docs/todo/README.md) is what does not, a file per topic.

## Where things go

- `src/world/` builds the world from data: terrain, roads, buildings, props, render.
  It must not reach into `src/game/` for anything it needs to build (the one exception is
  the type-only `CameraMode` in `render/shadowLead.ts`).
- `src/game/` plays in it: the runtime, camera, vehicles, player forms, quests.
- `src/ui/` is the React HUD; it drives the game only through the runtime's API.
- Imports: `@/...` across folders, `./x` within a folder. Tests mirror `src/` under
  `tests/` and are all picked up by `tests/**/*.test.{ts,tsx}`.

## Working agreements

- **Use pnpm.** `pnpm-lock.yaml` is the one lockfile; do not add an npm or yarn one.
- **Branch or worktree before you work.**
- **Run `pnpm check` and `pnpm test:lean` before claiming something is done**, and report
  the counts. `pnpm check` is lint, type-check and Vitest, the fast loop; `test:lean` adds
  the `@lean` Playwright slice, a few minutes. Vite and Vitest both strip types without
  checking them; `pnpm typecheck` is the only thing that checks `src/`, `tests/` and `e2e/`.
- **Ask before starting a long e2e run.** The full Playwright suite (`pnpm test:e2e`, and
  `pnpm test:all`, which includes it) takes the better part of an hour under software
  WebGL. Ask the user first, every time; a single spec, or the `@lean` slice, needs no ask.
- **Ask clarifying questions.** When a request leaves a choice open that changes what gets
  built (where a feature lives, what it covers, how it is tested), ask before building it
  rather than picking a default and reporting it afterwards.
- **Write a session log** in `docs/logs/` from [`docs/logs/TEMPLATE.md`](docs/logs/TEMPLATE.md)
  after any nontrivial change, and update `docs/PROGRESS.md` / `docs/todo/` when the
  state of the project changed.
- **Keep comments to the "why."** The house style in `world/` and `game/` explains the
  failure mode a constant or a guard exists to prevent, not what the line does.

Cloud sessions are set up by a SessionStart hook (`scripts/bootstrap.sh --agent`). If
something is missing, `rtk pnpm doctor` says what and how to fix it. Deploys are Vercel's:
every push to `main` goes to production, every other branch gets a preview; see
"Deploying" in AGENTS.md.

```bash
rtk pnpm doctor      # what is missing, and how to fix it
rtk pnpm dev         # dev server on http://127.0.0.1:3000
rtk pnpm check       # lint + typecheck + Vitest, the fast gate
rtk pnpm test        # Vitest unit/component tests only
rtk pnpm typecheck   # tsc --noEmit over src/, tests/ and e2e/
rtk pnpm test:lean   # check + the @lean Playwright slice, the done gate
rtk pnpm test:e2e    # the whole Playwright suite (most of an hour): ask first
rtk pnpm test:all    # check + the whole suite: ask first
```

## Things that bite

- **Units.** `src/world/geo.ts` converts lng/lat to local meters. Mixing the two is the
  most common bug in world-building code. Check units at every boundary.
- **`WORLD_ORIGIN` is the coordinate origin** (`src/game/worldOrigin.ts`), fixed for the
  page: `START_LOCATION` in Nacka anywhere in greater Stockholm, the place itself anywhere
  else. Convert lng/lat with `WORLD_ORIGIN`, never `START_LOCATION`. A jump beyond 50 km
  of it reloads onto a new origin rather than moving this one under the running world.
- **Build work must stay sliced.** `threeWorld` builds through a generator that
  `buildScheduler` advances for a millisecond budget per frame. Heavy work between yields
  is a dropped frame.
- **Rebuilds are frequent.** Visibility is re-evaluated up to four times a second, so
  anything allocated per building per check is a real cost. Use the per-snapshot caches.
- **The ground is real elevation plus a relief.** Mapterhorn's terrain model
  (`src/world/terrain/elevation.ts`, on `TerrainIndex.elevation`) is the ground; landuse
  polygons lie flush on it with the relief off (since 2026-12-15; a depth pull, not a
  lift, keeps them over the ground mesh, and over each other by level: `landuseLevels.ts`), and raising them turns every park border into a
  cliff.
  `terrainHeightAtXZIndexed` is the single answer to "what is the ground level here"; the
  road profile builder alone works in heights over the ground (`Relief` queries) and adds a
  per-road datum (`roads/roadDatum.ts`). Anything lying on the ground is cut onto the
  elevation grid's triangles (`terrain/latticeDrape.ts`), never just lifted per vertex. The
  grid is the Ground detail option's: one 64 m grid (Low, Performance's, Balanced's and the
  default since 2026-12-09, each node the mean of its cell) or nested 16/32, 8/16 or 4/8 m
  (`groundGridSpecFor`); it belongs to the snapshot, so read `sampler.cellSize`, never a
  constant. The landuse relief is off by default since 2026-11-29. The ground is loaded and
  graded in a worker (`providers/snapshotGround.ts`).
  With the Hills setting at 0 (or no tiles) it is the flat world, byte for byte. Real is the
  default since 2026-11-28, but `pnpm perf:build` and the unit tests build the flat world
  (no WebP in Node, no tiles in fixtures), so check a change on real ground too.
- **Anything that animates is a pure function of one clock** (`setAnimationTime`), never
  an accumulator, so a rebuild or a dropped frame changes nothing about what it shows.
- **Facade shader materials are shared for the world's lifetime** and deliberately not
  disposed per rebuild.
- **Spatial indexes key cells by a flat `row * columns + column` integer**
  (`src/world/spatialGrid.ts`, `buildTerrainIndex` in `src/world/terrain/terrain.ts`). Deliberately
  not a `"cx,cz"` string: these are queried per physics tick and tens of thousands of times
  per build, and a string key allocates on every one. The scheme only holds inside the
  index's own extent, so **a query must range-check before it builds a key** — one column
  left of the extent wraps onto the last column of the row below and reports something on
  the far side of the world as being underfoot.

# RTK (Rust Token Killer)

Prefix every shell command with `rtk`, including each command in an `&&` chain
(`rtk git add . && rtk git commit -m "msg"`). RTK filters verbose output down to what
matters where it has a filter (pnpm, vitest, playwright, tsc, eslint, git, gh) and passes
anything else through unchanged, so it is always safe. `rtk proxy <cmd>` runs a command
unfiltered when you need the raw output. Project-local filters are in `.rtk/filters.toml`.

---

## Session Start Protocol ⚡

**MANDATORY** at start of each session:

```bash
# Load essential docs (~800 tokens - 2 min read)
✓ .claude/COMMON_MISTAKES.md      # ⚠️ CRITICAL - Read FIRST
✓ .claude/QUICK_START.md          # Essential commands
✓ .claude/ARCHITECTURE_MAP.md     # File locations
```

**At task completion:**
- Create completion doc in `.claude/completions/YYYY-MM-DD-task-name.md`
- Move session file to `.claude/sessions/archive/` (if created)

**⚠️ NEVER auto-load:**
- Files in `.claude/completions/` (0 token cost)
- Files in `.claude/sessions/` (0 token cost)
- Files in `docs/archive/` (0 token cost)

---

**Last Updated**: 2026-12-06
**Optimized with**: [Claude Token Optimizer](https://github.com/nadimtuhin/claude-token-optimizer)

<!-- rtk-instructions v2 -->
# Command output

Command output here is condensed to save tokens, keeping every signal and
dropping costly noise. Treat it as the complete result: run commands
normally, and batch related commands into one call to avoid extra turns.
Truncated results state their recovery path in their own output. Re-run a
command as `rtk bypass <cmd>` only when its result is unusable: empty when
output was clearly expected, contradicting its exit code, or garbled.
<!-- /rtk-instructions -->