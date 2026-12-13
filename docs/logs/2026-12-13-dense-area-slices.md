# Cut the worst build slices at dense Stockholm spots, not just Nacka

Date: 2026-12-13
Branch: `claude/fps-1797183315` (open, PR #50)
Worktree: none (in place)

## Scope

Follow-up to the same PR's draw-call work: the user asked to run more performance tests
in dense areas. Every earlier `perf:build`/`perf:drive` baseline in this repo samples
Nacka (`START_LOCATION`), which is a moderate suburb. Central Stockholm is denser —
more roads, more crossings, more sidewalks per road — and its worst slices and frames
are much worse than Nacka's, independent of anything in this PR.

## What I found

`scripts/bench-world-drive.mjs` already supported a `--location` flag from this PR's
earlier commit, so I pointed a build/drive matrix at Sergels Torg, Gamla Stan and
Sickla, on both `main` and this branch. Sergels Torg was clearly the worst: builds ran
5-6 s with worst slices 57-100 ms (Nacka: a few seconds, worst slices in the 8-25 ms
range), and 60 s drives there showed frames up to 170 ms. Both `main` and this branch
showed similarly bad numbers at Sergels Torg, confirming the draw-call changes earlier
in this PR didn't move dense-area frame times either way — this is a pre-existing cost
in build slicing, not something the PR introduced or fixed.

I profiled Sergels Torg with a temporary `buildScheduler` instrumentation (recording
every slice over 8 ms with a timestamp matching the CPU profiler's own clock) plus a
`node --cpu-prof` capture during a drive, then matched the two to see which call chains
own the slow slices (both reverted before committing; `git diff` on `buildScheduler.ts`
and `bench-world-drive.mjs` is empty).

## Fix 1: cache each road's line segments for sidewalk/carriageway checks

`sidewalkWays.ts`'s `runsBesideCarriageway`/`alongCarriageway` decide whether a footpath
runs beside a road, and are called once per lifted ramp end via `gradeOf` in
`roadElevationProfile.ts`. The function re-derived every candidate carriageway's line
segments (and their reach-expanded boxes) from `road.points` on every call — the top
hotspot in the first profile: 44 occurrences, worst 144.4 ms, median 28.2 ms.

Segments only change when a road's points do, so they're now computed once per road and
cached in a `WeakMap<WorldRoad, {points, reach, segments}>` keyed on point-array identity
and `reach` (`segmentCache`/`segmentsFor` in `sidewalkWays.ts`). `alongCarriageway` loops
the cached flat `Float64Array` instead of rebuilding `dx/dz/lengthSq` from `road.points`
each time.

First attempt (segments built fresh per call, just factored into a function) made things
*worse* — 235 ms in 2 occurrences, because `segmentsOf` itself became the cost center.
The cache fixed that: worst slice in this chain dropped to 25 ms in the final profile.

## Fix 2: slice the spatial-grid build inside `surfaceQuadIndexJob`

`surfaceQuadIndexJob` (building the point-query index for road elevation) gathers a
profile map's surfaces in slices of `SURFACES_PER_YIELD` already, but then called the
plain `createSpatialGrid` **unsliced** on the full set of quads to build the index —
15-16 occurrences, up to 56 ms, on a central-Stockholm profile map with far more quads
than Nacka's.

Split `createSpatialGrid` (`src/world/spatialGrid.ts`) into a generator,
`createSpatialGridJob`, yielding every `GRID_ITEMS_PER_YIELD` (4,000) items across both of
its passes (bounding each item, then filing it into its cells), and made the existing
`createSpatialGrid` a thin wrapper that drains the job to completion in one call — every
one of its ~25 other call sites is unaffected. `surfaceQuadIndexJob`, already a
generator, now does `yield* createSpatialGridJob(...)` instead of calling the plain
function, so the grid build is sliced along with the rest of the job.

## Trade-offs and things left undone

- Several other hotspots showed up in the post-fix profile, each in the 20-50 ms range
  with no single call chain dominating: `platformColliders`, bridge-railing
  `sampleEdge`/`smoothRun`, `doorPavingJob`, the tunnel-geometry chain
  (`buildTunnelGeometryJob` → `buildLineRailingGeometryJob` → `forEachNear`), and
  `planDeckSheetsJob`. None of these is a clear single-biggest win the way the two fixes
  above were; chasing them further is diminishing returns for this pass.
- `buildEndpointGrid` (`structureReach.ts`) calls the plain `createSpatialGrid`
  synchronously from inside a slice rather than `yield*`-ing the job (it isn't itself a
  generator at that call site) — up to 18 ms per call in the latest profile. Left alone:
  a smaller cost than the two fixes above, and wiring it through would mean making
  `buildEndpointGrid` a generator and updating its own caller.
- Measured frame times at Sergels Torg are noisy: three repeated identical-code drives
  showed worst frames ranging 114-170 ms, so a single before/after number is not a solid
  read on real improvement at the tail. The more reliable signals used here are the
  build's own worst-slice number (less noisy, matches a `--runs` average) and which call
  chains disappear from the profiler's hotspot list.
- Re-profiled Gamla Stan after the fixes too: the `createSpatialGrid`/`sidewalkWays`
  chains are no longer near the top there either, confirming both fixes generalize
  past Sergels Torg. Its worst build slice is still 90 ms and its worst drive frame
  157 ms, both similar to before — Gamla Stan's remaining cost is the same long tail of
  scattered 20-60 ms chains (`doorPavingJob`, the tunnel-geometry chain,
  `buildEndpointGrid`'s own unsliced `createSpatialGrid` call at up to 32 ms), not
  something either fix here targets.

## Verification

```
rtk pnpm typecheck                              # clean
rtk pnpm vitest run tests/world/spatialGrid.test.ts tests/world/roads
                                                 # 40 files, 536 tests passed
rtk pnpm check                                  # lint and typecheck clean; see counts below
rtk pnpm test:lean                              # see counts below
```

Build fingerprint at Sergels Torg (`node scripts/bench-world-build.mjs --location
Sergels`) unchanged throughout (`8634c759`) — these are slicing changes only, not output
changes. Worst build slice there: 57-100 ms before, 47.0 ms after. Worst drive frame:
130-170 ms range before, 109.2 ms after (noisy, see above).

## Follow-ups

- `docs/todo/performance.md`: the "central Stockholm has the worst single slices" note
  needs its numbers refreshed to match this pass, and a note on the remaining scattered
  20-50 ms hotspots (platform colliders, bridge railings, tunnel geometry, door paving)
  for whoever picks this up next.
- Consider making `buildEndpointGrid` sliced too, if its ~18 ms cost becomes the next
  target.
