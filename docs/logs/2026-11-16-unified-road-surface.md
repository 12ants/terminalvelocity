# Roads as one surface: junctions, markings, sidewalks and bridges

Date: 2026-11-16 (worked 2026-11-11 to 2026-11-16)
Branch: `claude/road-network-seamless-mzydil` (open, PR #24)
Worktree: none (in place)

## Scope

"Improve the generation of the roads, bridges, sidewalks etc so they look seamless and
natural, especially when roads meet, intersect, merge or interact in any way. It is
important that they look like one continuous network. The look of the roads is more
important than the data they are drawn from. Ease of drivability is important.
Roundabouts and junctions need to look natural. Sidewalks, pavements and pathways should
blend in with their surroundings. The CPU cost to render this should be as low as
possible. Big rewrites are ok. Cover any type of road scenario and go for simplicity
rather than complexity. Merge lanes, have less railings on bridges, and unify the road
texture so merging lanes share a surface." Added while it was being built:

1. Every type of road.
2. Look more at bridges and overpasses, and how to handle their complexity.
3. Make the generation as easy on the CPU as possible.
4. It has to work with terrain elevation turned on.
5. Roads need to always be on top of the terrain.
6. Complex road connections should be simplified if possible.

The design was agreed before building ("Rewrite, build it through"):
[`../superpowers/specs/2026-11-11-unified-road-surface-design.md`](../superpowers/specs/2026-11-11-unified-road-surface-design.md),
with the plan beside it in `../superpowers/plans/`.

## What was wrong

Rendered from the committed tiles before the change (the start junction, the roundabout
260 m north of it, the motorway ramps and the motorway bridge): roundabout arms cut square
into the ring with their tips smeared over the pavement; each slip road's edge lines
painted across the lane it merged into; shade steps where one class's grey met another's;
pavements with notched kerb lines and slivers of lawn; railings between adjoining decks
and holes to the ground between two carriageways of one bridge.

All of it came from one decision: every mapped way was a ribbon of its own, and a
junction was whatever its ribbons made where they overlapped. Junction fans, fills between
parallel ways, paint fades, shade ramps, a per-road draw order and a pavement prober were
each a patch over one arrangement of overlapping ribbons, about 4,000 lines of them.

## The surface (`roads/polygonOps.ts`, `roadSurface.ts`, `surfaceWays.ts`)

The ways on the ground are widened to their width and joined into one outline per 128 m
tile, then closed: grown 2.5 m and shrunk 2.5 m. A straight kerb comes back where it was;
an inside corner comes back with that radius; a gap under 5 m does not come back. That one
operation is the junction corner, the merge gore, the seam between split carriageways and
the outside of a bend.

- **`clipper-lib`** does the polygon arithmetic, behind `polygonOps.ts`, in integer
  centimetres. Whole numbers are what make two tiles put the same vertices on the edge
  they share. `clipper2-js` was tried and dropped: it pulls in Angular.
- **2.5 m, not the 3 m of the spec.** Corner radius and gap fill are one number. At 3 m a
  six-metre median with its lamps and trees was paved over (a lamp-budget test caught it).
- **Mitered strips, round only where the closing rounds them.** With round joins at every
  bend the clipper carried three times the vertices through every later step.
- **Ways are simplified once, before they are cut into tiles' runs**, to 4 cm, so every
  tile widens the same line.
- **A lifted way gives the surface only its at-grade stretches** (`surfaceWays.ts`): a
  bridge must not lay asphalt on the water under itself.
- **Small traffic islands are paved over** (request 6): a hole in the carriageway of at
  most 120 m² that fits in 16 m. A roundabout's island is kept by its shape: it is round
  (0.99 or better, 4π·area/perimeter²) where what a slip lane cuts off is a triangle with
  its corners taken off (0.88 measured). A tile sees 16 m more of the ways round it for
  this, so two tiles agree about an island on their seam.
- **One asphalt** for every drivable class.

## On the ground, always (`roadSurfaceMesh.ts`, `reliefContours.ts`, request 5)

Every landuse polygon is a mound with a bank, so a surface with heights only at its kerbs
ran through each bank. Three attempts, the first two kept only as lessons:

1. Cutting each triangle's edges where the ground bends under them (`terrainBreaksAlongSegment`),
   an edge at a time: two parallel contours across a triangle zigzagged it for ever.
2. The same by clipping ears off the cut triangle: hundreds of triangles round a lawn's
   corner, and the lawn's point still showed through the triangle it ended inside.
3. What is built: the surface is partitioned along the banks' contours before it is
   triangulated, with two clips for any number of contours (inside an odd number of them,
   inside an even number). A contour is the mound's outline offset inward, so the clipper
   makes them too. Only the foot and the top of each bank are cut along; nine levels a
   bank made the partition three times slower.

Then, because a triangle can still lie along a curved contour and sag between its
corners: an edge whose middle is off the ground is split, the decision kept by the edge so
both triangles on it agree; and a last pass lifts each fitted triangle's corners until it
stands on the ground at its edge middles and its own middle. Raising only ever clears
more. A triangle of three collinear outline points is dropped: where its run crossed a
bank it stood on edge as a flap.

Measured over 700 m round the start (107 tiles, 125,000 sample points): the surface is
under the ground by more than 6 mm at 58 of them, all in triangles under 0.5 m across,
against 1,428 before the lift pass. A probe of the built scene found nothing over the
carriageway, flat (4,225 points) or with Hills at Real (1,369 points).

The last few millimetres are covered in depth: surfaces laid on the ground (carriageway,
paths, paint, paving) are pulled toward the camera by 0.2% of their distance, capped at
8 cm (`GROUND_SURFACE_PULL`). Uncapped it would paint the road up the houses in front of
it from a helicopter.

With elevation on (request 4) the surface is built over the relief and goes through
`drapeOnLatticeJob` like every ground layer, so what holds on the flat holds on the hill.

## Markings (`roadMarkings.ts`)

Paint is strips over the surface, by one rule: a line is painted only where no other
carriageway covers it. A centre line stops at a junction, a slip road's edge line stops
where the lane it joins begins, and nothing is painted through a roundabout's mouth. The
strip is drawn 25 cm wider than its line each side and the shader paints the line's share
of each pixel (`uPaintLine`): at its own 12 cm a line was under a pixel from any driving
distance and came out as dots.

The road shader no longer paints lines across a way's own width: its eight layout
uniforms and three branches, evaluated for every road fragment and fed zeros, are gone,
and so is the median layout (`ROAD_LANES.median`) nothing draws any more. A zebra
crossing's stripes are all it paints.

## Sidewalks (`sidewalks.ts`)

The carriageways that take a pavement, grown by its width and closed, minus the
carriageway, plus the paved footways. Laid like the road surface a few centimetres over
the ground, then every corner on the carriageway's edge is raised to the kerb, so the
paving falls away from the kerb and ends level with what is behind it. `PavementIndex.topAt`
is answered from its triangles. `PavementOccupancy` is paved from the carriageway outline.

## Bridges (`bridgeDecks.ts`, requests 2)

Decks that come within reach of each other at one height are one sheet: their strips
joined and closed like the ground's, one slab under it, and a railing along the sheet's
outline only, from 1.2 m off the ground, open where another road's surface carries on.
Two ways one over the other are never one sheet, whatever joins each to a third.

- **Heights are blended across a sheet**, each way's own down its middle. With real
  ground the two carriageways of one bridge come out decimetres apart (each spans between
  its own ends) and at the nearer way's height the deck had a ridge down every seam.
- **Physics stands on the sheet** (`RoadElevationProfile.sheeted`), so what is drawn is
  what is driven on.
- **A sheet is cut across each way at its profile's sample points**, which makes every
  piece a plane and needs no fitting. Fitted by halving triangles, one interchange took a
  1.4 s slice.

## Cost (request 3)

`pnpm perf:build`, start location, second run of two:

| | before | after |
| --- | --- | --- |
| first build | 1733 ms | 2439 ms |
| worst slice | 23.2 ms | 25.6 ms |
| streamed rebuild, world in | 1201 ms | 974 ms |
| streamed rebuild, street in | 1975 ms | 1033 ms |

Each tile's outlines, its triangles (with the landuse under them, `terrainSignatureInBox`)
and its sidewalk are kept on the tile and handed from one snapshot to the next, which is
why a streamed rebuild is faster than it was and a first build is not.

## Trade-offs and things left undone

- **A first build is 0.7 s slower**, behind the loading curtain. The clipper is most of
  it; the 16 m of extra reach a tile needs for islands is part.
- **Gone with the pavement prober**: sidewalks on bridge decks, dropped kerbs and tactile
  paving where a path meets the street, lowered kerbs across driveways, paving run up to a
  facade. A sidewalk runs under a building or over water where its width takes it there.
- **Gone with the junction module**: turning circles (a dead end is round), the median's
  double line, per-road inspection of ground roads (the inspector reads the surface as one
  record).
- **A gravel path beside a street is not joined to it**: gravel and asphalt are two layers.
- **The paving's slabs are square to the world**, not to each street.
- **No collider under the seam a sheet paves between two decks.** A body on the deck is
  held by the elevation query, which has the sheet.
- **The inside of a sheet is not railed where two of its ways part at different heights**
  over real ground; the blend covers the usual decimetres.

## Verification

```
pnpm lint                                  # clean
pnpm typecheck                             # clean
pnpm test                                  # 221 files, 2572 tests passed, 3 skipped
playwright test --grep @lean --trace off   # 4 passed (3.0 min)
pnpm perf:build                            # table above
```

The full Playwright suite was not run. Rendered before and after with a scratch harness
(the world built in a page from the committed tiles, any camera pose): the start junction,
the ramps south of it, the roundabout 260 m north, the motorway bridge, flat and with
Hills at Real.

## Follow-ups

Mirrored in [`../todo/rendering.md`](../todo/rendering.md) and
[`../todo/streets-and-night.md`](../todo/streets-and-night.md).

- Deck sidewalks and dropped kerbs, on the new surface.
- Keep sidewalks off water and out of buildings.
- Bring the first build's cost back down.
