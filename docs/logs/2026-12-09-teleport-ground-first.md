# A teleport loads its world at once and puts its ground in first

Date: 2026-12-09
Branch: `claude/teleport-ground-first-179678268822113` (open; the first load's half merged in PR #24)
Worktree: none (in place)

## Scope

"When teleporting, the ground and ground height should render first." Follows
`2026-12-09-ground-first-load.md`, which did the same for the first load.

Measured with a teleport from the start to the opening ride's stop, 1.6 km off (Nacka,
SwiftShader, 960x540, system log mirrored to the console):

- The teleport only moved the player. The world round them came from the restream, up to
  a second later, centred 420 m ahead of a player standing still, and was swapped in whole
  once its street and buildings were built too: the ground came last, not first.
- The snapshot's data (and so its ground heights) took 12.5 s: 1 s for the cached
  elevation tiles, then 7.5 s grading the ground under the roads, which is 40 ms of work.
- With it built ground-first, the ground still went in 12 s after the data: in play the
  build had the base share of each frame.

## The teleport's own load (`terminalVelocityRuntime.tsx`)

`applyTeleport` calls `loadWorldUnder`. A destination more than `RESTREAM_COVERAGE_SAFE`
(700 m, the restream rule's own line) from the centre of the snapshot on screen is loaded
at once, centred on the player, with `loadWorld(..., teleport = true)`. It is a streamed load
(no curtain, the player keeps playing) whose `replace` cancels the build in flight and is
previewed: the old world leaves the scene when the new ground goes in (`groundIn`), and
the rest fills in over it. The restream's anchor, position and centre are set to the
destination, so the next check does not load a second snapshot 420 m ahead.

Not for a hop inside the world on screen: a ground-first build would take it back to bare
ground for nothing. Not under the first curtain, whose load it would replace.

The height needs nothing new: `regroundAfter` and `regroundBodies` set the walker, the blob
and every body on the new snapshot's ground as its data arrives, before any of it is built.

Until the teleport's world commits, the build gets the missing-street share of a frame
(`teleportLoadRef`). The street layer the old snapshot builds round the player at once
covers the anchor, so that share alone never applied.

## The ground grading's slices (`elevationSource.ts`)

`runSliced` handed the thread back at each of the job's yields. In play a timer waits for
the frame being drawn, so each yield was a frame: 19 of them, about 400 ms each under
SwiftShader, for 40 ms of grading (a CPU profile showed the thread idle, not busy). It now
runs `SLICE_BUDGET_MS` (8 ms) between hand-backs, and the elevation resample uses the same.

| teleport, Nacka to the ride's stop, SwiftShader | data | ground in | world in |
|---|---|---|---|
| before | 12.5 s (restream) | with the world | ~30 s+ |
| after | 5.1-5.7 s | 7.5 s | 25 s |

## Trade-offs and things left undone

- The surfaces after the ground take about 17 s in play under SwiftShader (2.6 s of the
  same work behind the curtain): the build's share of a slow software frame. On hardware
  frames that is a few seconds.
- The vector tiles for an area with no precomputed manifest take ~3.4 s; their
  normalisation is already sliced on a 6 ms budget, so the rest of it is SwiftShader's frame
  pacing.
- Between the teleport and the data, the player stands on the old snapshot's height for the
  destination (its coarse far grid: 3 m off here), as before.

## Verification

```
pnpm check                                          # 317 files, 3715 passed, 3 skipped
pnpm exec playwright test e2e/teleport-ground-first.spec.ts   # 1 passed (33 s)
pnpm test:lean                                      # 317 files, 3715 passed, 3 skipped; 10 @lean specs passed (6.9m)
```

`e2e/teleport-ground-first.spec.ts` (not `@lean`): a teleport logs its own load at once,
its ground goes in with nothing over it, the walker stands on the new ground, and the
surfaces and the world follow.

## Follow-ups

- Hardware capture of a teleport.
