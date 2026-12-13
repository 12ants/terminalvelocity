# Slice the skyline's own geometry build, not just its records

Date: 2026-12-13
Branch: `claude/fps-1797183315` (open; see note below — may be restarted post-merge)
Worktree: none (in place)

## Scope

Follow-up to the same session's dense-area work: the user asked to optimize skyline
generation specifically. `bench-world-build.mjs` already timed the skyline separately from
the rest of a build (`skyline Xms over Y pumps, worst Zms`), and at Sergels Torg that worst
number was 22.6-57.8 ms — on par with the worst slices anywhere else in the build, yet the
skyline was never sliced by `buildScheduler`: `pumpSkyline` runs off its own deadline/
`atLeastOne` logic outside the scheduler, so it never showed up in the CPU-profile hotspot
lists keyed on `buildScheduler`'s own slices.

## What was unsliced

A skyline cell (128 m, "a few dozen buildings in a dense quarter" per the module's own
comment) is one mesh. `buildSkylineCell` triangulated every building in the cell — walls,
underside, roof — in one synchronous call, however many buildings that cell held. Records
(`prepareSkylineRecords`, the facade-matched window layout) were already sliced per
building with their own deadline; the geometry pass after them was not.

## The fix

Split `buildSkylineGeometry` (`buildingSkyline.ts`) into three pieces: `beginSkylineGeometry`
(an empty buffer set), `addSkylineBuilding` (one building's triangles into it) and
`finishSkylineGeometry` (the buffer-to-`BufferGeometry` tail). `buildSkylineGeometry` itself
is now a thin wrapper over the three for callers with no need to slice (tests, the near
tier's facade-cap fallback, shaderWarmup's dummy cell).

`threeWorld.ts`'s `buildSkylineCell` now takes a `deadline` and keeps a per-cell build in
progress (`skylinePartials`, keyed by the cell object — stable per snapshot via
`skylineCellsFor`'s cache) across calls, returning whether it finished. Its three callers
(`drainSkylineQueue`, and `coverSkylineFor`/`ensureSkylineFor`'s own `while (!buildSkylineCell(...)) yield;`
loops) resume an unfinished cell on their next call rather than losing the partial work.

## The guarantee that had to stay, and the one that didn't

`pumpMissingSkyline`'s comment is explicit: a cell with no mesh at all, near enough to
matter, must appear "even on a tight frame budget, so active collision boxes never stand
in empty air." That guarantee forces the *first* candidate cell of a pump call to complete
fully regardless of the deadline — correct, and kept (`guaranteeVisible` in
`drainSkylineQueue`, applied only to `missingSkylineQueue`).

A *stale* cell being rebuilt (the `skylineQueue`) is different: `buildSkylineCell`'s own
comment says the mesh it replaces "stays on screen until this moment" — the old mesh is
still there, so forcing its *replacement* to finish in one frame has no visual-continuity
argument behind it, only "well, it always did." That path is now let through sliced.

First attempt dropped the forcing for records too, on both queues: hung a Playwright run
dead (and, caught sooner, two full-suite Vitest runs) inside `flushSkyline`
(`pnpm test:lean`'s blocking "build everything" helper), because that passes
`deadline = -Infinity` and expects a forced call to always make some progress.
`prepareSkylineRecords`'s own per-building deadline check (`performance.now() >= deadline`)
trips immediately when the deadline is already in the past, so with no forcing at all a
record never gets cached and the same cell sits at the front of the queue forever. Records
are cheap (50-100 µs a building per `SKYLINE_RECORD_SLICE_MS`'s own note) — the fix keeps
them always forced on a forced call, on either queue, and only gates *geometry's* forcing
on `guaranteeVisible`.

## Trade-offs and things left undone

- `buildEndpointGrid` (`structureReach.ts`) still calls the plain, unsliced
  `createSpatialGrid` from inside a generator that could `yield* createSpatialGridJob(...)`
  instead — up to ~20-32 ms in the dense-area profile. Not done this pass.
- The `bench-world-build.mjs` "skyline worst" figure measured here (the build's own
  `world.pump(0)` loop) isn't the same code path as a running game's `pumpSkyline(deadline, true)`:
  the harness forces one cell to completion per call the same way the live game's missing-
  queue cells still do. The improvement shows up because central Stockholm's near-tier
  cells (hidden behind the near tier's own full-detail buildings, so not collider-critical)
  go through the now-sliced `skylineQueue` path, not because the harness itself changed.

## Verification

```
rtk pnpm typecheck                                        # clean
rtk pnpm vitest run tests/world/threeWorld.test.ts tests/world/buildings/buildingSkyline.test.ts
                                                           # 2 files, 222 tests passed
rtk pnpm check                                            # lint and typecheck clean; 339 files, 3970 tests passed, 3 skipped
rtk pnpm test:lean                                        # see below
```

Added a test in `buildingSkyline.test.ts` proving `beginSkylineGeometry`/`addSkylineBuilding`/
`finishSkylineGeometry`, run one building at a time, produce byte-identical positions, grid
attributes and index arrays to a single `buildSkylineGeometry` call — the property the
whole refactor depends on.

Build fingerprints unchanged at both Nacka (`5aabfbc6`) and Sergels Torg (`8634c759`).
Sergels Torg's worst skyline-pump time (the build harness's own measurement) dropped from
22.6-57.8 ms (pre-fix, this session) to 8.5-17.3 ms across repeated runs. The 60 s drive's
worst frame stayed in the same 98-110 ms range as the `sidewalkWays`/`createSpatialGrid`
fixes left it (two single runs of 230-300 ms turned out to be contention with a concurrently
running `pnpm check`, not the code — a clean rerun with nothing else running matched the
lower range).

## Follow-ups

- ~~Slice `buildEndpointGrid`'s `createSpatialGrid` call~~ Done same day: both its callers
  (`extendConnectedBridgeChainsJob`, `extendConnectedRailChainsJob`) were already
  generators, so it became `buildEndpointGridJob`, `yield*`-ing `createSpatialGridJob`.
  Worst Sergels Torg build slice: 47ms → 32.7ms (fingerprints unchanged).
- The remaining dense-area hotspots from the broader session
  ([log](2026-12-13-dense-area-slices.md)) are still open: `platformColliders`,
  bridge-railing `sampleEdge`/`smoothRun`, `doorPavingJob`, the tunnel-geometry chain,
  `planDeckSheetsJob`.
