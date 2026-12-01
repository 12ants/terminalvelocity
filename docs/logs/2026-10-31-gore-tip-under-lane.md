# No grass through the motorway where a gore's point runs under a lane

Date: 2026-10-31
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-31-joined-deck-stubs.md`](2026-10-31-joined-deck-stubs.md),
whose report named this as the next item. On the drive along the motorway north of the
start, a triangle of grass about 6m by 3m stood in the right lane, at 18.1769E 59.3135N.
The previous log and `docs/TODO.md` gave its place as 18.1792E 59.3137N, read off the
wrong frame. Both are corrected here.

## What it was

A grass polygon, the gore between a slip road and the motorway, ends in a point 7 degrees
across. The point lies under the motorway's right lane, between the centreline and the
kerb, aimed along the road. Two things let the grass through.

### 1. The drape had no cross-section where the point's ridge tops out (`pushOutlineBreaks`)

The two sides' banks meet in a ridge up the point's bisector. That ridge climbs from
nothing at the tip to the mound's full height a ramp over the sine of half the angle
further in: about 10m here. The drape looks for the ground bending along the centreline
and both kerbs, none of which crosses the ridge. It also takes a cross-section at any
outline vertex inside the ribbon, and a ramp either side of it: the tip itself, ground 0.

So the road ran straight from a cross-section past the wedge, 0.184m up, to one at the tip,
0.072m. The ridge's shoulder between them is a corner the straight line passes under:
the drawn ribbon stood 1.9cm under the solved ground there.

`pushOutlineBreaks` now also takes a cross-section where a corner inside the ribbon tops
out: up its bisector, the polygon's ramp over the sine of half the corner's angle, at most
60m (`CORNER_RIDGE_REACH`). At a reflex corner the bisector points out of the polygon; the
cross-section is then straight, and the drape's simplification drops it again. With it,
the road clears the solved ground by 3.0cm there, the clearance it keeps everywhere.

### 2. The drawn bank topped out a quarter of the way up the point (`insetRing`)

That left a sliver. The drawn mound is laid as contours inset from the outline
(`insetRing`), and an inset corner moves along its bisector by its exact miter, clamped at
four times the inset. At the 7-degree point the exact miter is 16 times the inset. Clamped,
the drawn bank reached full height a quarter of the way up the point from where the solved
ground does, and stood 1.9cm over the road at the tip.

The clamp is there so that a needle-sharp corner is blunted rather than thrown across the
polygon. That only happens where the exact miter runs past the corner's own sides. At a
corner turning toward the inset whose exact miter lands within both its sides, the miter
is the true offset, and is now used unclamped. Reflex corners, the notch cut into a
polygon, keep the clamp, as does any corner whose miter would run past its sides. A mound's
inset is at most its area over its perimeter, so on a park bank the exact miter almost
always fits.

Measured against the drawn grass mesh on a 25cm grid round the tip, the road now clears it
by 2.6cm or more.

`insetRing` also lays the shore bands. Their corners turning toward the water are changed
the same way where the exact miter fits.

On the shipped tiles, within 1.5km of the start, 79 corners of 51 of 628 landuse polygons
take the exact miter where they were clamped; around Sergels Torg, 57 corners of 39 of 610.
Several lie where a polygon meets the tile's edge at a shallow angle.

## How common

Within 800m of the start, ground roads whose drawn ribbon goes under the solved ground,
leaving out where the road is dug on purpose: 3 of 588 before, the motorway and two
footpaths; 2 after.

Against the drawn landuse meshes, sampled every metre along every non-path ground road
within 800m, 4 roads have it over them, by 16-96cm. Depths like that look like dug
approaches the per-point dig test missed; they were not looked into. The metre spacing
also missed the gore's sliver, which a 25cm grid found.

## Trade-offs and things left undone

- **Two footpaths still dip under their ground** near the start, by 5.5cm and 0.5cm. Not
  looked into, nor the 4 roads the drawn-mesh survey found.
- **A clamped corner is still wrong**, where its exact miter runs past its sides: the drawn
  bank tops out nearer the corner than the solved ground there. Only a true straight-
  skeleton offset would get those right.

## Verification

Before and after renders against the previous commit:

- the motorway from a driver's eye height toward the gore, and the gore from above;
- the water at 18.0631E 59.3270N, and an area at 18.1040E 59.3270N, for `insetRing`'s other
  uses;
- the retail polygon near the start whose corner moved furthest, 36 times its inset.

The grass in the lane is gone. Elsewhere only a few pixels changed: along a tile edge, and
along a railing.

Each new test was checked against a mutation of the code it covers: no ridge cross-section,
the ridge a ramp in rather than a ramp over the half-angle's sine, the ridge down the wrong
side, the corner always clamped, reflex corners mitered exactly, and the exact miter used
even past the corner's sides. Each fails a test.

Build cost, against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`, the two trees alternated twice, the median of builds 2-5):

```
              before                     after
start         749ms, worst 26.0ms        840ms, worst 26.5ms
Sergels Torg  2041ms, worst 76.4ms       2033ms, worst 65.0ms
```

The start was run again, alternated three times: 788ms against 768ms, in the same 1473
slices. Both differences are within the spread of builds on this machine, which ran slow
throughout this measurement.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2132 tests passed
  test:e2e      # 26 passed (10.6m), software WebGL
```

## Follow-ups

- The two footpaths near the start that dip under their ground (18.1841E 59.3154N,
  18.1742E 59.3166N).
