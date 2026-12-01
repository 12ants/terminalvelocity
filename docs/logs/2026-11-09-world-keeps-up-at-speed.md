# The world keeps up with a fast driver: cheaper street layers, no cancelled worlds, a bigger build share at speed

Date: 2026-11-09
Branch: `claude/awesome-maxwell-7rnojq` (open)
Worktree: none (in place)

## Scope

"Build the world ahead faster as the player moves, both the base and street layer should
load in faster (if the player is driving very fast). Try and determine what is the most cpu
hog and make adjustments accordingly." Then, part way: "everything does not have to load in
at once." Asked and answered before building: the builder may take more of each frame when
the player is moving fast, rising with speed.

## What was slow

Profiled with `node --cpu-prof scripts/bench-world-build.mjs` at Nacka (three full
rebuilds and nine street-layer rebuilds, inclusive CPU):

- **A street-layer rebuild was four fifths pavement planning**: 2603 of 3118 ms. Every
  rebuild, every 120 m, planned the pavement of every way in its 400 m reach again, most of
  them planned by the last one already. Within it, per probe: the water test (514 ms, a
  shoreline ring walked in full for every probe, since a sea is too big to file in the
  grid's cells), the carriageway test (400), the footway lookup (375), the building test
  (258), the driveway lookup (148).
- **A full rebuild** was 65% surfaces (road corridors 13%, road geometry 11%, junctions 8%,
  parks 5%, elevation profiles 5%, the tree scatter 4%), 30% its street layer (the
  pavements 23% of the whole) and 4% the buildings layer.

And three things that were not CPU but how it was spent:

- **Each streamed snapshot cancelled the build in flight.** At 4 ms a frame a full rebuild
  is about five seconds of frames; on boost (150 m/s) a snapshot is asked for every 3.5 s.
  On a machine whose frames already take 25 ms to draw, `perf:drive` (below) had none of
  eleven snapshots ever swapped in: each was thrown away by the next.
- **A streamed world waited for its own street layer** before it went in: a third of the
  build, the street on screen being fine meanwhile.
- **The street layer was starved past about 100 m/s.** The near tier of buildings moved at
  every 250 ms check, its rebuild was always in flight when the street layer asked, and the
  street layer was not rebuilt at all between two snapshots: 56% of frames had the player
  past its reach at 150 m/s.

## Pavements planned once per way per snapshot

`planPavementsJob` takes a `PavementPlanCache` (`createPavementPlanCache`): a way planned
once is handed back as the same runs, and a rebuild plans only the ways it has not met. The
cache lives on the snapshot's `StreetContext` (`pavementPlanning`, made by its first street
layer, with the corners and fills it paves and the path ribbons it lays).

For that to be sound the plan must not depend on where a layer is built round, and it did:
the carriageways, footways and driveways a pavement stops at, crosses or takes in were the
layer's own reach, and so were the ways a pavement carries on into round a bend
(`continuations`). They are now the whole snapshot's drawn ways. That changes what is built
for ways near a layer's edge, which now see a carriageway or footway just past it, and so
the build's fingerprint (`51dd0006` to `a232cbad`). With that fixed, the cache changes
nothing: the three street legs' fingerprints are the same with it and with a fresh cache
each time (`cd4b915d`, `db915f3a`, `67fb7174`).

## Two exact speed-ups under it

- `ringIndex.ts`: a ring's edges filed in 8 m bands of z, so a point-in-ring test walks the
  few edges crossing its band. The same crossing test on the same edges, so exactly
  `pointInRing`'s answer (tested against it on random points and every vertex's level). The
  water test uses it.
- `isPointOnAnyRoad` asks its own grid of 12 m cells: its query is a point widened by a
  motorway's half-width, and at the 40 m cells it visited up to four city blocks of
  segments. Its answer is "any", so the order does not matter; `roadDirectionAt`, which
  returns the first segment it finds, keeps the 40 m grid and its answers.

Both left the build's fingerprint as it was (checked each alone against `51dd0006`).

## Streamed snapshots queue

`replace(data, { incremental: true, queue: true })` lets whatever is building finish and
starts the snapshot after it; a snapshot still waiting when a newer one comes is dropped
for it. The runtime queues streamed loads only. A first load, a teleport or a Hills reload
still cancels, since the old place is not wanted. `isBuilding()` counts a queued snapshot.
Render options changed while one waits are built with it.

## The world before its street layer

`rebuildAllJob` swaps a streamed world in under the street layer on screen
(`disposeRootKeepingStreet` moves it to the new root, with everything that animates, lights,
collides and is stood on), then builds the new world's street layer in the same job, and
the buildings layer again if that street layer's neon signs differ on a building drawn in
full (the facades were lettered round the kept layer's signs). A first world, or one after a
teleport, has no street layer near the player (`streetShownNear`, measured from what the
street layer was built round), and builds its own before it goes in, as before: the
fingerprint of a first build is unchanged by this.

## The street layer at speed

- `pump` starts a street layer the moment the scheduler is free and one is due
  (`startStreetIfDue`), as well as the runtime's check. The buildings layer still goes
  first; the street layer no longer waits a whole check behind each of its rebuilds.
- It is built further ahead of a fast player: `STREET_LEAD_SECONDS` (1.5 s) of their speed,
  between the old 25% of its reach (100 m) and 60% (240 m), and no further than twice the
  way the direction was read over. The runtime tells the world the speed
  (`setTravelSpeed`). Below 67 m/s nothing changes.

## The builder's share of a frame

`worldBuildBudget.ts`: 4 ms a frame up to 15 m/s (54 km/h), rising to 10 ms at 60 m/s and
over. The speed is read off how fast the world's anchor moves (`createGroundSpeed`,
smoothed over half a second, a jump of over 400 m/s read as a teleport), so it is the same
for every vehicle. The render budget is fed the frame without the extra share: it would
otherwise pull the building distance and the resolution in for frames made long on
purpose, just when the world is being built to keep up.

## Measurements

`pnpm perf:build` (Nacka, Node, ranges over the runs of this session, warm and cold):

| | before | after |
| --- | --- | --- |
| street rebuild | 257-454 ms over 699-816 slices | 82-256 ms over 303-404 slices |
| full rebuild, first load | 846-1425 ms over 2524 slices | 898-1385 ms over 2523 slices |
| streamed snapshot | in when its street layer is | world in at 541-866 ms, its street layer at 850-1235 ms |

`pnpm perf:drive` (new: a drive round a 600 m loop simulated frame by frame, a frame being
8 ms of drawing plus the builder's pump, never under 16.7 ms; 45 s each). "Before" is the
previous commit with its fixed 4 ms. "Street gap" is how far the player got from what the
street layer on screen was built round, and "past reach" the frames on which that was over
its 400 m:

| speed | before | after |
| --- | --- | --- |
| 25 m/s | 1 of 2 snapshots in, 3.1-3.4 s; gap 167 m, 0% past | 2 of 2, 1.6-1.9 s; gap 133 m, 0% |
| 60 m/s | 4 of 4, median 3.7 s (worst 4.5); gap 388 m, 0% | 4 of 4, 1.2-1.4 s (worst 1.8); gap 139-206 m, 0% |
| 100 m/s | 7 of 7, 3.4 s (4.7); gap 760 m, 13% | 7 of 7, 1.0 s (1.3); gap 167 m, 0% |
| 150 m/s | 9 of 11, 3.3 s (3.8); gap 1105 m, 56% | 10 of 11, 1.1 s (1.4); gap 217-260 m, 0% |
| 150 m/s, 25 ms draw | **0 of 11**; gap 1200 m, 81% | 10 of 11, 2.2 s (2.9); gap 505-554 m, 3-7% |

The frames it cost: at 8 ms of drawing, a mean of 16.7 ms before and 17.2-17.7 ms after at
60-150 m/s, worst frames 27-33 ms both (a slice's overrun and the collector). At 25 ms of
drawing, a mean of 29.4 ms before, 33.8 ms after.

## Trade-offs and things left undone

- While a streamed world's street layer is built (a few hundred milliseconds of work), the
  last one stays up over it. With Hills up its pavements were draped on the last snapshot's
  elevation grid, which is resampled round another point; they may sit a few centimetres
  off the new ground until their own lands. Not seen; not looked for.
- Driving fast costs frames, by agreement: up to 6 ms more of each while something builds.
- The first street layer of each snapshot still plans every pavement in reach from scratch
  (with the faster probes), a quarter or so of a full rebuild; the cache is per snapshot.
  Carrying it across snapshots needs a way to tell that a way and what lies round it are
  the same in both.
- A queued snapshot also waits for a street or buildings layer in flight, a fraction of a
  second, rather than cancelling it.
- A fast player's street layer keeps as little as 160 m of the street behind them.
- `perf:drive` is Node: no GPU upload, no shader compiles, one snapshot streamed again and
  again round a loop rather than new ground. Nothing here was measured in a browser.

## Verification

```
pnpm check           # lint clean, typecheck clean; 215 files, 2601 passed, 3 skipped
pnpm exec playwright test --grep @lean --trace off   # 4 passed (3.0 min)
pnpm perf:build      # fingerprints as above
pnpm perf:drive -- --speed <25|60|100|150> [--draw 25]   # the table above
```

New tests: `ringIndex.test.ts` (against `pointInRing`), `worldBuildBudget.test.ts`, four in
`pavements.test.ts` (the plan cache: once per way, the same runs as without it, carrying
round a bend into a way only the cache knows, nothing kept from a cancelled plan), and
seven in `threeWorld.test.ts` (a streamed world under the kept street layer, a first world
with its own, a teleport not keeping it, queueing, only the newest queued, a first load
still cancelling, render options changed while queued). Switching the queue or the kept
street layer off fails three of them.

## Follow-ups

- In `todo/performance.md`: the next hogs of a full rebuild, and checking `perf:drive`'s
  drives in a browser and on a GPU before tuning the budget or the lead further.
