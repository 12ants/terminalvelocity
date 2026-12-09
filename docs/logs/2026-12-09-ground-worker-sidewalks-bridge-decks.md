# The ground in a worker on one 64 m grid, sidewalks laid ahead, bridge decks without dents

Date: 2026-12-09
Branch: `claude/ground-worker-bridge-decks-17968146304756`, from `main` after PR #29 merged
(the first five commits were made on that PR's branch after its merge)
Worktree: none (in place)

## Scope

Asked, after the faster ground and road build
([log](2026-12-09-faster-ground-and-road-build.md)):

1. "Radically fix the in game load times, especially the ground height generation."
2. "Also improve the sidewalks / the bridges need to not be so bumpy but flat / maybe use
   a very low resolution on the ground height." Asked which way each should go, the
   answers were:
   - sidewalks: build speed (they took too long to appear while the world loaded or streamed);
   - bridges: smooth, but still following the terrain;
   - the ground: a single 64 m grid.

Measured under SwiftShader in headless Chromium (4 cores), central Stockholm or Nacka as
named. No hardware GPU was available.

## 1. The ground in a worker

Fetch, decode, resample and road grading of a snapshot's elevation run in one page-wide
module worker (`providers/ground.worker.ts`, its client `groundWorkerClient.ts`, entered
through `snapshotGround.ts`):
a load message when the snapshot is asked for, a grade message with the packed streets
once its map data is in, one answer. On the main thread each tile decode and each grading
slice waited behind a drawn frame, and under software rendering a frame is 100-400 ms, so
a teleport's 150 ms of ground work took about 7 s. The road classing that needs the
renderer's style tables moved to `terrain/gradedStreets.ts`, so the worker's bundle stays
free of three.js. Without a worker, or if it fails, the main thread loads the ground as
before.

The ground was graded at 3.9 s into the first load instead of 4.9, and 6.0-6.3 s after a
1.6 km teleport instead of 7.2-8.1 (one or two runs each, timing marks since removed).
The `@lean` load-path spec still sees the shipped tiles fetched, now from the worker.

## 2. One 64 m grid by default

A new Low ground detail: one 64 m elevation grid with no finer patch round the player
(`groundGridSpecFor`). Each node is the mean of the z13 pixels in its cell, for cells of
48 m and up. Point-sampled, a 64 m node is whatever one pixel says, and the ground
aliased; finer grids keep their point read and smoothing, so their output is unchanged.
Performance and Balanced use it, and a stored tier that matched its preset but for the old
Coarse ground moves to it (render options revision 6).

Everything lying on the ground is cut onto the grid's triangles, so a coarser grid is
less to cut. In a teleport rebuild the drape took 216 ms against 282 on Coarse, the parks
132 against 174, and the whole rebuild 1.72 s against 1.94. Over three alternating first
loads at Nacka the ground was on screen at 4.3-4.7 s against 4.6-5.9 s, and the world
built at 10.1-10.9 s against 10.9-12.3 s. From the air the two grids look nearly the
same. The prefetch (`scripts/prefetch-world.mjs`) lists the 64 m grid too; the start
area's shipped tiles already covered it.

## 3. Sidewalks laid ahead and kept

A street layer rebuilt while driving spent two fifths of its work on sidewalks. Each tile
it had not seen was planned and laid, and every tile's paving was filled, draped and
indexed again, even the ones it already had. Now each piece keeps its laid part, draped
on the snapshot's ground or flat, and its height index, in WeakMaps keyed by the piece
(`sidewalks.ts`). The merge copies them in. While nothing else builds, the tiles the next
layer will want, ahead of the player, are laid in whatever time a frame has left
(`pumpSidewalksAhead` in `threeWorld.ts`), with the same calls the layer makes.

`pnpm perf:drive` at 30 m/s: street layers within a snapshot took 50-105 ms, from 82-225;
the sidewalk work inside them came to 189 ms over 13 layers, from 666. The geometry is
byte-identical on flat ground, and a piece draped alone matches draping the whole merge
exactly (tested; this holds while the merge is under 65,536 vertices, the case where the
drape shares edge vertices).

## 4. Bridge decks: fitted, not taken for planes

What a car drives on over a bridge is mostly the deck sheet (`bridgeDecks.ts`), which joins
the ways of one deck into one surface. Its height is a blend of its ways' heights, so
the seam between two carriageways falls smoothly from one to the other. Measured along
every sheeted way in central Stockholm (PLACE 18.0700, 59.3245), the blend stayed within
2-10 cm of each bridge's own profile, but the sheet's triangles stood up to 1.26 m off the
blend. They were laid `planar: true`, on the assumption that every piece cut at its ways'
samples is a plane. A piece on one way's strip is; one across a seam is not. And
the cells, one per way for every other stretch, cancel under the partition's even-odd
rule wherever two ways' cells overlap over a seam, so pieces ran from one way's kerb to
the other's. On the trunk ramps at Tegelbacken, two ways 1.5 m apart, the wheels dropped
a metre into a dent every few metres.

The top is now fitted like the ground's surface (`DECK_FIT`, 5 cm either way), and
`planar` is gone from `roadSurfaceMesh.ts`. Single-way pieces stay planes and are not
split; the seams are. A new `raise: false` skips the pass that lifts fitted triangles
onto what they lie on. That pass exists so the ground never shows through a road; a deck
has nothing under its top, and raised, it stood a centimetre over the deck colliders
(`bridgeColliders.test.ts` caught it).

| bridge ways in sheets (169), central Stockholm | before | after |
| --- | --- | --- |
| triangles to blend, worst | 1.26 m | 0.10 m |
| triangles to blend, 90th percentile | 0.36 m | 0.06 m |
| worst grade change between 1 m steps, 90th percentile | 35% | 8% |
| worst grade change, worst way | 238% | 13% |

The cost: the sheets' top triangles went from 21,500 to 47,000 (drawn, with undersides and
walls, 59,000 to 111,000), and planning all 24 sheets from scratch took a median 1,236 ms
against 1,146 (five runs each, uncached). At 1 cm it was 180,000 triangles. Two
exact savings came out of the profiling:

- `sampleRoadElevation` finds its stretch by halving rather than walking from the start.
  The sheet asks it of every way near each point it lays, and physics asks it too.
- `triangulateOnGroundJob` keeps the ground height it asked for at each edge's middle and
  each triangle's middle, and the raise pass reads those instead of asking again. The
  ground's road surface goes through the same code, so it saves there too, with the
  same triangles.

## 5. Bridge profiles: sags filled

A bridge's lower bounds are its deck lift and each crossing's clearance, dilated at the
road grade (`maxTwoPass`), which makes a tent round each one. Between two tents the deck
fell back down. A footway on a deck by Centralbron climbed a metre, fell two and climbed
two and a half again in 166 m.

Each bridge's dilated bounds are now raised to their upper hull (`upperHull`): the lowest
profile over them that never turns from falling back to rising, so a deck rises and falls
once, at most as steeply as before. It is applied through `lift`, so a deck beside it
rises with it, and before the propagation, so the ways it meets ramp to it. The timing
matters: the crossings are resolved lowest layer first, and a deck over this one reads
its height. So each bridge is filled once all its own lifts are in and before the first
crossing of a higher layer, and the top layer after the loop. Filled after everything, a
lower deck raised under an upper one would eat into the clearance the upper was lifted
for.

The fill also straightens the approaches, from a 6% tent to the hull's own grade (4.7%
in the unit test's case).

## Before and after, what a car drives on

`bridgeprobe.cjs` (scratch) samples every tagged bridge within 900 m of central Stockholm
every 2 m, by its profile and by what physics stands on (`roadElevationAtPoint`):

| 94 bridges | before | after |
| --- | --- | --- |
| profile: turns between rising and falling | 21 | 13 |
| profile: bridges with 2+ turns | 6 | 3 |
| surface: turns | 147 | 46 |
| surface: bridges with 2+ turns | 31 | 13 |
| surface: worst grade change, 90th percentile | 28% | 6% |
| surface: worst grade change, worst bridge | 499% | 66% |
| surface to profile, worst | 9.0 m | 0.93 m |
| points with no surface under them | 19 | 1 |

What is left at the top is at the ends of ways: a deck cut square where it lands, whose
end the probe samples just off, and a junction where another way's surface stands within
half a metre.

## Trade-offs and things left undone

- Twice the deck triangles, and 8% more time planning the sheets. One centimetre was
  eight times the triangles for nothing a wheel can feel. A cell scheme whose cells do not
  cancel over seams would let the fit split less; not attempted.
- The fit checks each edge's middle and each triangle's middle. Across a seam the blend is
  S-shaped, so a long edge whose middle sits on the S's middle passes. The worst measured
  is 0.10 m. With two ways sampled at the same distances, cells cancel over the whole
  seam, and a sliver can exceed the split depth (0.12 m in a test). Real profiles are not
  sampled in lockstep.
- Where the sheet blends two ways up to 2 m apart (`SAME_LEVEL`) in a gore, the blend
  itself stands up to 0.97 m off a way's own profile. That is by design: they are one
  deck there.
- The V troughs on the trunk ramps at Tegelbacken (12% grade changes) are a tunnel's dig
  carried out into them (`propagateRampsAcrossJunctions`), below grade. `deckCurves.ts`
  rounds only bends off the ground, and rounding a dug sag raises its bottom into the cap.
  Left as they are.
- The hull is applied once. A later lift, from a partner deck or the junction
  propagation, can leave a small sag again.
- No hardware GPU measurement.

## Verification

```
pnpm vitest run tests/world   # 161 files, 2,055 tests, before the docs
pnpm check                    # see the PR
pnpm test:lean                # see the PR
```

New tests: `bridgeDecks.test.ts` ("lays its top on the heights it blends across a seam",
1.12 m off on the old code, under 0.15 now); `roadElevationProfile.test.ts` ("carries a
deck across between two decks it clears", a 2.2 m sag before); the sidewalk piece tests
from section 3.

## Follow-ups

- Deck sheet cells that do not cancel over a seam (`docs/todo/streets-and-night.md`).
- The tunnel dig's V troughs in bridge ramps at Tegelbacken (`docs/todo/streets-and-night.md`).
