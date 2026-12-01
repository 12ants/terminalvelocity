# A skyline to the horizon, no blocking rebuilds, colliders that stay put

Date: 2026-11-01
Branch: `claude/practical-bohr-1t8kwa` (merged to `main` as `769b71d`; the follow-up below on top)
Worktree: none (in place)

## Scope

1. Improve performance so the game does not stutter while the world loads and streams.
2. Less pop-in for buildings: the roads were visible for miles, the houses and facades
   were not. Sacrifices are fine, but shadows and lights stay.
3. Let the pop-in radius for houses and trees grow, and load fewer of them at a time.
4. Building hitboxes must not despawn or flicker.

## What was wrong

Read from the code first, then measured with `pnpm perf:build` and a scratch profiler that
timed and profiled single build slices (`world.pump(0)` per call, the node inspector
around the slow ones):

- **A budget change rebuilt the whole world, blocking.** `setRenderBudgetScale` called
  `startRebuildAll` with no `incremental` flag, so `scheduler.flush()` ran the entire build
  in one call: 1 to 3.5 s on this machine for the shipped areas. It fires exactly when the
  frame is already slow (45 frames under 45 fps), and the freeze kept it slow, so the
  budget stepped down again 45 frames later: up to five such freezes in a row, then one
  more on each step back up.
- **The budget pulled the building distance in to 35%.** 400 m became 140 m with the PS2
  look, under fog capped too thin to hide it, while roads kept drawing to 1200 m.
- **Buildings stopped at 400 m, and beyond the facade radius they were unlit boxes.** At
  night the boxes between 240 m and 400 m were black slabs and past them there was
  nothing, while the street lights carried on to the horizon. That is the "roads for
  miles" in the screenshots taken before (one dark tower beside one lit one).
- **The buildings layer was culled to the camera's frustum.** Every turn of the view
  changed the set and rebuilt the layer: every roof and box mesh, a material each, and a
  facade batch replace that ran as one 17 ms slice. Each turn also opened on the previous
  view's buildings and filled in over the next check and a run of slices.
- **The snapshot held buildings 140 m behind the player.** Buildings were clipped to 560 m
  round a stream centre placed 420 m ahead of the player, so a restream dropped
  everything more than 140 m behind them.
- **Every restream dropped every building collider.** `buildingLayer.setWorld` removed all
  live bodies and left the next `update` to add them back.

## No blocking rebuilds (1)

`setRenderBudgetScale` now only updates the effective quality and marks the buildings
layer for a rebuild, which the runtime's next `updateVisibleBuildings({ incremental })`
slices like any other. The surfaces never rebuild for a budget change at all: the street
lights are no longer scaled by it (a dimming street is the wrong thing to give up for
frame time, and they are one instanced draw), and the rest of what the budget touches
(trees, the facade cap) is read by the next stream's build anyway. A build that read the
old values knows, on commit, that it is stale (`effectiveVersion`).

The building distance now stops at three quarters of the tier's under the budget
(`MIN_DISTANCE_SCALE`) instead of 35%; the facade cap and the resolution still go all the
way down. The fog no longer follows the budget either (see 2).

The baked shadow map re-rendered on every frame while any build was in flight, ten
seconds or so of full shadow passes per stream whether or not anything had moved. A
staged build changes nothing on screen until it is swapped in, so the world now counts
its swaps (`revision()`) and the runtime re-renders the map on that.

## The skyline (2, 3)

Buildings are drawn in two tiers.

- **Near** (`nearBuildingDistance`, half the tier's building distance: 200 m with the PS2
  look, 250 m balanced): as before, a facade per building where the cap allows, a roof
  mesh each, shadows, doorsteps, inspection. It is now the facade tier outright; the
  per-building box past the facade radius is gone.
- **Skyline** (`skylineDistance`: 850 m with the PS2 look, 650/1000/1200 m by tier): every
  other building in range, merged into one mesh per 128 m cell (`buildingSkyline.ts`):
  a box per footprint, the same flat or pitched roof the near tier would give it, its
  facade's wall colour, and a window grid in the shader, darker glass by day and 45% of
  panes lit warm at night, fading to its average past a few pixels so it does not
  shimmer. One material for the world's lifetime. No shadow: the shadow map reaches a
  couple of hundred metres, inside the near tier.

The tiers split by whole cells, so no building is ever in both or neither: a cell's
skyline mesh is hidden exactly while the committed near layer draws it, and when a cell
leaves the near tier its skyline mesh is built as part of the near rebuild, before the
swap. A cell enters the near tier within the near distance and leaves only 48 m past it.
Skyline cells are built near-first, one per slice, in whatever is left of the frame's
4 ms once nothing else is building, and kept while in range (plus 160 m). A new snapshot
keeps every cell whose buildings are the same (a fingerprint of the ids), and a cell that
did change keeps its old mesh on screen until the new one is built.

The near tier is chosen by distance alone, a cell at a time, so turning the camera
rebuilds nothing; three.js still culls each roof against the frustum as it draws. The
facade batch build (`replaceJob`) and the facade records (4 a slice, was 8) are sliced
finer. The facade cap went from 5000 to 6000 on the balanced tier, since it is now spent
all round the player rather than in view.

The fog is set by the skyline distance now, not the near one: with the PS2 look its
density went from 0.006 to 0.0028, so the city is visible to 850 m and gone by the cut.

Trees: the tier caps went up (balanced 3500 to 6000, high 6000 to 9000, performance 1000
to 1600) and the scatter reaches as far as the skyline plus the drift allowance (1200 m at
most), so the planting's edge is under the same fog as the city's.

## Building data round the player (2)

`WORLD_DATA_RADIUS.buildings` went from 560 m to 1300 m: 880 m behind a player who has just
restreamed, enough for the PS2 look's skyline on every side. The tiles fetched already
covered the 1500 m terrain radius; only the clip changed. Measured on the shipped tiles,
the buildings were about 2% of a snapshot's JSON and are now 7 to 11%: Nacka 336 to 1771
buildings (+0.8 MB on 7.8 MB), Sergels Torg 561 to 3217 (+1.5 MB on 18.9 MB). The route corridor's tile width
is its own constant now (`ROUTE_CORRIDOR_PAD_METERS`, still 560 m), so the committed tile
cache still covers it.

Everything that walks the whole snapshot's buildings was checked: the facade records'
neighbour tests, the doorsteps and the neon go through spatial grids already. The physics
layer worked out every centroid on every refresh; it does so once per snapshot now.

## Colliders that stay put (4)

`buildingLayer.setWorld` reconciles by id. A building the new snapshot still has, with the
same collider (the descriptor is pure, so the same footprint on the same ground compares
exactly equal), keeps its very bodies: nothing is removed from the broadphase or added
back. One whose collider changed is swapped in place in the same call. One that is gone
loses its bodies. Then the active set is reconciled round the last focus at once, so a
building new to the snapshot has its walls before the player moves.

## Small things on the way

- `parsedColor.ts`: balconies, awnings and facade walls set a colour per instance with
  `Color.set(string)`, a regex parse and an sRGB conversion each, measured as a fifth of
  the balconies' slice. Parsed once per string now.
- `cullsBuildingsToView` is gone with the frustum culling it chose.
- `pnpm perf:build` finishes and times the skyline after the world, so the fingerprint no
  longer depends on how many cells the last pump fitted.

## Trade-offs and things left undone

- The skyline is a box per footprint: no courtyards (as the old box), no facade detail, no
  inspection records, no lamp light map. Past 200 m none of it was readable.
- The near tier changes a whole 128 m cell at a time, so the facade boundary is a ragged
  square ring rather than a circle. At 200 m and more it reads as distance.
- The lamps, furniture and signals still reach the street-detail distance from the build's
  anchor while the player can drift up to ~520 m from it before the next stream: late in a
  long straight the street ahead runs out of lamps until the next build lands. Not changed
  here; in TODO.
- The first frame after a swap still uploads all of the new world's geometry to the GPU at
  once; the build is sliced, the upload is not.
- The trees are still one instanced batch per kind, so every tree is in the shadow pass.
  Splitting them per cell would let the shadow camera cull them; in TODO.
- Only the night was checked visually: the opening keeps the clock at night and the
  screenshot script could not move it. The skyline by day is the old box fallback's
  material with darker panes.
- Every frame figure here is from node or SwiftShader. Nothing was measured on a GPU.

## Verification

Build timings, `pnpm perf:build` (node, the shipped tiles, two runs each, cold then warm):

| | before | after |
|---|---|---|
| Nacka world build | 1371 / 958 ms, worst slice 54 / 25 ms | 1289 / 828 ms, worst 39 / 13 ms |
| Sergels Torg world build | 3510 / 2633 ms, worst 61 / 35 ms | 2766 / 2082 ms, worst 59 / 25 ms |
| skyline, after the world | none | 59-102 ms over 114-147 cells, worst cell 2.5-4 ms |
| near buildings built | 169 / 317 | 78 / 143 (the rest are skyline) |

A near-tier swap while moving across Sergels Torg (8 steps of 73 m): 11-32 ms over 11-19
slices, worst slice 2.7-9 ms (was a 17 ms facade replace slice on every swap, and a swap
on every camera turn).

```
pnpm check      # lint, typecheck, Vitest: 189 files, 2350 tests, all passed
pnpm test:all   # Vitest as above; Playwright 29 passed, 1 failed (40.2 min)
```

The failure was `stamina-save.spec.ts`: after the reload, WAKE UP was still there 5s after
X. It was merged before the run finished, at the user's request, and fixed after (below).

Screenshots under SwiftShader at night before and after: the tower that was a black slab
has lit windows, and lit low blocks fill the horizon on both sides where there was nothing.

## The WAKE UP race, after the merge

`startFromOpening` (`e2e/worldReady.ts`) pressed X and gave WAKE UP the default 5s to go.
The hold ends in the key handler, but the button goes with the next frame that announces
it, and under SwiftShader frames of the opening were measured (rAF gaps in the page) at up
to 7.7s on `main` before this change as well as after. Steady frame times after WAKE UP
were the same on both (median 1000ms before, 917ms after, max 3.1s and 3.2s). The spec
failed two runs in six on this change and passed two in two on the old `main`. It now
gives the button 30s, and still fails if it never goes.

One thing the change did add to those first seconds: logging every program link in the
page showed the skyline's linking 475ms after the curtain lifted on a first visit. The
warm-up world builds its skyline last, after the real world has reached its own first
cell. The shader warm-up now compiles a one-building skyline mesh on its first tick, and
the link no longer shows after the curtain. The boxman's and the shadow depth program's
late links (1.2-3.3s each under SwiftShader) predate this change and are in TODO.

The full gate on that fix then failed `bus-interior-walk.spec.ts` (29 passed, 1 failed):
the rider had not moved 0.3m in the cabin within 30s of W. The opening seat (merged earlier
the same day) holds the walk for 3.1 game seconds after WAKE UP, and at about a frame a
second with eight physics ticks a frame at most, that and the walk together are about the
whole 30s. It passed the run before. The spec now waits out the seat in game time
(`simSeconds`) before it checks the bus is driving and presses W.

## Follow-ups

- Street detail (lamps, furniture, signals) reaching only the street-detail distance from
  a build anchor the player drifts away from (TODO).
- Tree batches per cell, so the shadow camera culls them (TODO).
- A hardware capture of the skyline's draw calls and the near-tier swap (TODO, with the
  existing hardware baseline item).
- Spread the GPU upload of a swapped-in world over frames (TODO).
