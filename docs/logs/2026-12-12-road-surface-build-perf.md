# Road surface build: Float32 cut buffers, sidewalks planned in the workers

Date: 2026-12-12
Branch: `perf/road-surface-build` (open)
Worktree: none (in place)

## Scope

Find why roads load slowly, then make the sidewalk and bridge generation cheaper.

## Cut buffers

`subtractCutsJob` (`terrain/groundCuts.ts`) wrote its output into `number[]`; it now
writes into a Float32-backed `GrowableFloats`, which removes much of the copy and GC cost.
`perf:build` fingerprints are unchanged. Cold build 6.3 s to 5.1 s in one noisy run.

## Sidewalks in the surface workers

`planTileSidewalkJob` now delegates to the pure `tileSidewalkJob`. `surfacePlanClient`
gained `sidewalks(inputs)`, and `sidewalksAheadJob` in `threeWorld.ts` requests tiles from
the workers (when at least 4 are due), waits per tile, adopts the result and falls back to
the main thread. The tile clipping is the Clipper-heavy part, so it leaves the frame budget.

## Trade-offs and things left undone

- Bridge deck sheets were profiled (`planDeckSheetsJob` about 1.7 s) but not changed.
- The sidewalk offload is not measured in a browser, so its benefit is unproven.

## Verification

```
pnpm vitest run tests/world/terrain   # 227 passed
pnpm vitest run tests/world/roads     # 39 files, 508 tests
pnpm perf:build                       # fingerprints matched before the worker change
```

## Follow-ups

In `docs/todo/performance.md`, "Road surface build".
