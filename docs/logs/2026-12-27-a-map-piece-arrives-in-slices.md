# A map piece arrives in slices

Date: 2026-12-27
Branch: `claude/project-thread-pdtxe3`
Worktree: none (in place)

## Scope

leonel: "the game still stutters sometimes". Measure the newest build first and fix the biggest
cause.

## What paused

The phone's speed test of 2026-12-27 01:50 UTC had three to six frames over 100 ms in each 45 s,
most of them outside the timed parts (building, ticks, drawing). Chrome traces of the test's two
city drives, the processor slowed three times and the draw calls stubbed out, name the stop: the
handler in `terminalVelocityRuntime` that receives a streamed snapshot, 107 to 124 ms in one go.
In it: which roads are laid (18-43), the ground index (26-36), the water index (29-42) and the
colliders (15-27).

Part of it was done over again. The renderer built the same ground index for its buildings a few
frames later, and the water's heights were worked out twice, by the water index and by the rivers
that fall.

## What changed

- `src/game/snapshotArrival.ts`: that work as a job. A streamed snapshot has 2 ms of it a frame;
  a first load and a teleport do it at once, as before. The old snapshot is played in, whole,
  until the new one is ready; a newer load on the way drops it, and a change of the settings the
  job was run under does it over.
- `buildGroundIndexJob`, `buildWaterIndexJob`, `waterSurfaceHeightsJob` and
  `applyWorldGenerationJob` are the old functions with yields in them, and the old functions run
  them through.
- The ground index is kept per landuse array and settings, the water's heights per water array
  and ground.
- `partitionPolygonsJob` yields between its two clips.

## Measured

The same drives, one processor for both builds, two runs before and one after.

| | before | after |
|---|---|---|
| longest single stay in the arrival's work | 107-124 ms | 21 ms (the colliders, still in one) |
| frames' tasks over 50 ms, city by day | 281, 297 | 220 |
| the same, by night | 217, 245 | 190 |

The counts over 100 ms went from 8 and 18 to 4 by day, and from 18 and 4 to 8 by night: too
noisy on this machine to say more than that nothing got worse.

## Trade-offs and things left undone

- A streamed piece is there some frames later than it was. It is asked for hundreds of metres
  ahead.
- Memory clean-ups are the longest stops left: 40 to 90 ms each, slowed three times, in some runs
  and not in others.
- Bridge sheets (`planDeckSheetsJob`) have slices of up to 48 ms. Bridges are being changed
  elsewhere, so they were left alone.

## Verification

- `pnpm perf:build -- --location Sergels`: the world's fingerprint is `d89c131d` before and after.
- Lint 0 errors, types clean. Vitest: 456 files, 5,057 passed, 3 skipped and 1 failed, on the
  door cache being kept by a ground that two snapshots now shared. The renderer keeps its caches
  by a copy of its own since; that file's 221 tests pass.
- `@lean` Playwright slice: 12 passed.
