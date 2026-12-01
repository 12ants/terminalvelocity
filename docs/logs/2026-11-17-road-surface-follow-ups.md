# Road surface follow-ups: sliced steps, sidewalks that end square, sidewalks on bridges

Date: 2026-11-17
Branch: `claude/road-network-seamless-mzydil` (open)
Worktree: none (in place)

## Scope

"Continue", after the one road surface was merged (PR #24,
[`2026-11-16-unified-road-surface.md`](2026-11-16-unified-road-surface.md)). Taken as
the follow-ups that log left, in the order they serve the original request:

1. Sidewalks that run under buildings and out over water ("sidewalks and pavements and
   pathways should blend in with their surroundings").
2. The first build, 0.7 s slower than before the surface ("make the generation as easy on
   the CPU as possible").
3. Measuring 2 against the commit before the surface on the same machine showed what
   matters more: the longest slices of a streamed rebuild, run while the player drives,
   had doubled.

Then, asked which of the things the surface dropped to rebuild next, with the choices
put as options: "Sidewalks on bridges" ("a raised sidewalk band inside each edge of a city
street's bridge sheet, on the sheet's own heights, joined to the street's sidewalk at each
end") and "Cache deck sheets" (keep them across streamed snapshots like the road tiles).

4. Sidewalks on street bridges, which needed the ground's sidewalk to stop properly
   where a street leaves the ground first (sections 4 and 5).
5. Deck sheets kept across snapshots (section 6).

## 1. Sidewalks in buildings and water: measured, left alone

The street layer's sidewalk triangles were tested against every water polygon and
building footprint, with the layer built round seven points 300 m apart round the start:

| layer at | sidewalk | in water | in buildings |
| --- | --- | --- | --- |
| 0, 0 | 87,418 m² | 23 m² | 499 m² |
| 300, 0 | 92,990 m² | 0 | 568 m² |
| -300, 0 | 109,508 m² | 23 m² | 2,266 m² |
| 0, 300 | 88,275 m² | 5 m² | 440 m² |
| 0, -300 | 65,635 m² | 0 | 292 m² |
| 300, 300 | 71,545 m² | 5 m² | 527 m² |
| -300, -300 | 80,142 m² | 23 m² | 2,607 m² |

Water is noise. Building overlap is 0.3 to 3%, and rendered at the two largest spots it is
paving running up to a facade and under the wall, which is where a real pavement ends and
what the old prober went out of its way to do ("paving run up to a facade"), and a footway
a shed stands on. Nothing of either shows. Cutting footprints out would cost a clip per
tile for no visible change, so the backlog item is closed rather than built.

## 2. Contours that cut nothing (`curvesThatCut`, `polygonOps.ts`)

The road surface is partitioned along the contours of every landuse bank in its tile
before it is triangulated, so no triangle lies across a bank (`partitionPolygons`). Both of
the partition's clips sweep every edge of every contour. But landuse lies mostly beside the
streets, not under them, so most of a tile's contours never meet its carriageway.

A contour that neither crosses nor touches an edge of the surface, and does not lie inside
it, has the whole surface inside it or outside it. It cuts nothing: left out, the pieces
are the same and only the clip each comes back from changes. `curvesThatCut` drops those
before the clips, testing contour edges against the surface's edges in a 4 m grid, and one
contour point against the surface by crossing count. A touch counts as a cut, so a contour
through a vertex of the outline is kept.

With none left, the surface still goes through one clip on its own (the difference with no
curves), so it comes back strictly simple as the pieces always did; `toPolygons` does not
make it so, and a pinched outline let the triangulation run triangles from one lobe into
the other.

`pnpm perf:build`, start location, second (warm) run of two:

| | main | this change |
| --- | --- | --- |
| first build | 1967 ms | 1825 ms |
| streamed rebuild, world in | 910 ms | 887 ms |
| streamed rebuild, street in | 966 ms | 955 ms |

This machine ran the same build at 2439 ms the day before, so compare within a row. The
fingerprint changes: the same pieces come back from a different clip, in a different order
and from another starting vertex, and are triangulated from there. Rendered against `main`
with the harness (the start junction, the ramps, the roundabout, the bridge, flat and with
Hills at Real) every shot of the roads matches within 22 pixels of a million; the one other
difference is distant buildings on the horizon of the last shot, which had not yet swapped
to their detailed versions in one of the two runs. Probes for anything over the carriageway
found the same as before: nothing with Hills at Real, and on the flat only the road group's
own crossing plates.

## 3. Every road step sliced

The build runs as generators the scheduler advances a 12 ms budget a frame; a step that
runs longer between two yields is a dropped frame. The 2026-11-16 log measured the worst
slice of a first build at 25.6 ms against 23.2 ms and called it even. Measured today
against the commit before the surface (`ce7e205`), on one machine, interleaved, the
streamed rebuild's worst slice had gone from 10-15 ms to 20-54 ms, and the street layer's
from 6-11 ms to 18-35 ms.

To find the steps, the scheduler was made (temporarily) to spin 0.2 ms in a named function
at the start of each step, and the build profiled at a 0.1 ms interval, so every step's
samples could be cut out of the profile on its own. The road code's long steps, all of them
work that ran whole between two yields:

| step | longest, profiled | now |
| --- | --- | --- |
| a tile's sidewalk triangulated (`buildSidewalkPiece`) | 35 ms | `buildSidewalkPieceJob` |
| the street layer's paving as one geometry (`sidewalkGeometry`) | 23 ms | a job, two pieces a slice |
| the walking index over it (`buildSidewalkIndex`) | 13 ms | a job, two pieces a slice |
| a tile's surface triangulated (`tileTriangles`) | 32 ms | `tileTrianglesJob` |
| a sheet's railing round an interchange | 27 ms | `buildLineRailingGeometryJob`, 120 posts a slice |
| a sheet's strips, joined and closed | 23 ms | a slice each |
| a tile's surface joined and closed | 20 ms | a slice each (`closedSurfaceJob`) |
| sorting the roads into surface and ribbons (`surfaceWaysFor`) | 19 ms | `surfaceWaysForJob`, 400 roads a slice |

The ground triangulation yielded every 48 pieces. On a flat tile the whole network is one
piece, so a whole tile's triangles and their ground heights ran in one step: it now
counts ground heights asked for and yields every 1,200, in the triangle loop and the lift
pass alike. The paving geometry's normals are computed a piece at a time, which is what
`computeVertexNormals` gives, since no vertex is shared between pieces (a test holds it
to three.js's own). None of it changes what is built: the fingerprints are the ones before
it, the build's and every street layer's.

`pnpm perf:build`, start location, warm, three runs each interleaved with `ce7e205`:

| | before the surface | now |
| --- | --- | --- |
| first build | 1406-1730 ms | 1910-2139 ms |
| worst slice, first build | 17-24 ms | 19-25 ms |
| worst slice, street rebuild | 6-11 ms | 7-13 ms |
| worst slice, streamed rebuild | 10-15 ms | 14-19 ms |
| streamed rebuild, world in | 770-963 ms | 892-960 ms |
| streamed rebuild, street in | 1129-1482 ms | 953-1023 ms |

The longest steps left in the road code are single clipper calls (a sheet's strips, a
dense tile's closing, a sheet's partition) at 10-15 ms unprofiled. The steps from before the
surface (the ground index, the ground plane, facades, tree props) are as long or longer.

## 4. Ground sidewalks end square where a street leaves the ground (`surfaceWays.ts`)

A sidewalk goes round the end of its street's surface, which is right for a dead end.
But the surface also ends wherever a street leaves the ground: at a bridge's abutment, a
tunnel's portal, and one sample into the climb wherever a ramp starts up. There the
round end lay across the road that carried on: a kerb across the carriageway and a disc
of paving at the foot of every ramp in built-up ground. Measured on deck height over the
ramps and bridges near the start, about 230 m² of it; rendered at the ramps 350 m south
of the start, a paving disc under the Y of two ramps.

So each end of a lifted stretch that is down at the ground (within 1 m of it: higher is
a deck joining a deck, and a cut there would take the sidewalk under it) emits a cut: the
first metres of that stretch, as wide as the road and the widest pavement either side,
butt-ended so it starts on the line where the street leaves the ground. A new surface
layer, `cut`, draws nothing; `planTileSidewalk` lays the sidewalk round the cuts as round
the carriageway.

Where a street ends in two ramps going different ways, what is left of its round end
between their two cuts is a wedge of paving on its own. A piece under 30 m² whose outline
a cut made is dropped (the scraps measured 10-25 m²), judged whole before the tile's
edge cuts it, so a sidewalk crossing a seam is never taken for a scrap.

## 5. Sidewalks on street bridges (`bridgeDecks.ts`)

As the option put it: a band inside each edge of a sheet, 1.6 m (the width the old deck
sidewalk had; the ground's pavement is 4.4-6.2 m, which on a deck would be most of the
carriageway), a kerb's height over the deck, on the sheet's own heights. It is the inner
1.6 m of the sheet's outline, kept along the stretches of its ways that have one, and laid
by the ground's own sidewalk builder (`buildSidewalkPieceJob`) with the deck's height plus
a kerb for its ground and the deck's cells for its cuts, so each piece is a plane like the
deck under it. The parapet is raised onto it where it stands on it.

- **Which streets**: the ones that take a pavement on the ground (`takesDeckSidewalk`:
  `takesPavement` with bridges and their layer allowed), along stretches of built-up
  ground by the same density rule, and only stretches that stand over their grade
  somewhere, not ones only dug.
- **Where it starts**: the stretches are surfaceWays' `lifted`, which begin on the line
  the cuts of section 4 start on, and the band is butt-ended there. So the ground's
  sidewalk, outside the kerb, ends square on the line where the deck's, inside the edge,
  begins: the pavement narrows onto the bridge, as the old one did.
- **Where it does not go**: round a hole in a sheet (the gap between two carriageways of
  one bridge is a median), on the side facing another deck at the same level within 12 m
  (the other carriageway as a sheet of its own, or a ramp alongside), and beside a footway
  mapped on a deck of its own within 3 m. The first render had a sidewalk railed round the
  gap between the interchange's two carriageways south of the start; the second, round
  the outer edges of the separate carriageways facing each other.
- **Walking on it**: the street layer draws the sheets' sidewalks within its reach as a
  mesh of their own (`world:pavements:decks`), not draped, since a deck stands on its own
  datum, and the pavement index asks both and answers the higher top under the ceiling.

## 6. Deck sheets kept across snapshots (`DeckSheetCache`)

A sheet is planned again only when what it is planned from changed: its ways' points and
their heights (both kerbs and the middle), lifts, thicknesses and sidewalk stretches, and
the decks and footways its sidewalk keeps clear of, hashed to the millimetre. A kept sheet
comes back with a geometry of its own over the same arrays (the deck bucket disposes the
one it is given), and with this snapshot's own height lookup. The fingerprint is the same
with and without it.

It saves less than it was expected to. At Gamla Stan, timed inside the job, sheet planning
is about 710 ms of a first build and 300-410 ms of a streamed rebuild without the cache,
260-360 ms with it: of 17 sheets, 7 keep their inputs from one snapshot to the next. The
other 10 stand on elevation profiles that came out differently, by decimetres and in
places 1.4-2.7 m (logged per way: the heights change, the points do not). That is the
grade separation's answer moving with the snapshot, not the cache missing, and it is in
the backlog as its own item: a bridge that changes height when the world restreams.

## Trade-offs and things left undone

- **The first build is still about 0.5 s slower than before the surface**, behind the
  loading curtain. Most of it is the clipper's unions and the closing and the ground
  triangulation. Keeping deck sheets across snapshots (section 6) does nothing for a first
  build.
- **A single clipper call cannot be sliced.** The worst streamed slice is 14-19 ms against
  10-15 ms; what is left over is those calls.
- **Sidewalks still run into buildings and over the odd few square metres of water**, on
  purpose (section 1).
- **Most of the interchange south of the start has no deck sidewalk**: its edges face
  ramps on other sheets within 12 m, which the partner rule reads as decks beside it.
  Consistent (no sidewalk between two decks), but a street bridge with ramps alongside
  gets none on that side.
- **Lamps on a deck stand where they did**, a few metres in from the parapet on the
  carriageway, not on the new sidewalk.
- **A cut is as wide as the widest pavement** either side of the road leaving the ground:
  it can trim a cross street's sidewalk right at a bridge head.
- **Footways beside a deck are found by box**, any point of one within reach of the
  sheet's ways. A footway crossing near a bridge's end can take that end's sidewalk.

## Verification

```
pnpm check                                  # lint, typecheck clean; 221 files, 2583 passed, 3 skipped
playwright test --grep @lean --trace off    # 4 passed (3.2 min), after every section
pnpm perf:build                             # tables above; warm first build 1.7-1.9 s after 4-6
```

Harness renders against `main`, flat and with Hills at Real, after the contour filter
(section 2); the slicing changed no fingerprint, so it needed none of its own. After 4-6:
the probe for anything over the carriageway found nothing with Hills at Real and only the
road group's crossing plates flat, as before; the ramp junction, the interchange's ramps
and the raised roundabout 830 m west rendered flat and with Hills at Real. With Hills at
Real a set of parapets stands over open ground north-east of that roundabout; it does on
`main` too.

## Follow-ups

In [`../todo/rendering.md`](../todo/rendering.md) and
[`../todo/streets-and-night.md`](../todo/streets-and-night.md): dropped kerbs and tactile
paving, turning circles, the rest of the first build's cost, deck heights that move with
the snapshot, lamps onto the deck sidewalks, and the parapets standing over open ground
with Hills at Real.
