# Ways side by side drawn as one road, one deck per bridge, tapers and seam copies

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

Make the generated roads, bridges and walkways blend and merge so they look natural:

1. Where two roads connect, they should merge at the connection point.
2. Where several roads lie next to each other, they should merge into one big road,
   especially on bridges.

Measured first, on the shipped tile cache with a standalone viewer (a page that builds one
`ThreeWorld` at a lng/lat and renders fixed cameras through SwiftShader). What was wrong:

- **Centralbron** is mapped as two 12m one-way trunk carriageways whose centrelines are
  9-12m apart, plus footbridges. Each was its own deck with a railing on both sides, so a
  parapet ran down the middle of the bridge. Where the two overlapped less than a
  railing's inset, water showed between them.
- One carriageway was **lifted to 4.93m** over a street its way crosses. The other way
  stops short of that street and stood at 2.27m, a 2.6m step down the middle of one
  bridge.
- Every road crossing a **tile seam** was drawn twice for ~39m. On a bridge the two
  copies' railings each stood on the other's deck. The junction test therefore took both
  railings, inner and outer, off for the length of the overlap, and the two decks fought
  for one depth (speckled lane dashes).
- On the ground, a pavement 1-3m from its street showed a strip of verge between the two,
  and so did the median of every divided road.
- One-way carriageways painted a two-way centre line, so a divided road read as two roads.
- A street carrying straight on into a narrower one ended in a translucent stub sticking
  out past the narrower one's kerbs.

## 1. Side-by-side fills (`src/world/roads/roadCorridors.ts`, new)

Each drawn way is walked at stations 2m apart. At each station, the nearest parallel way
on each side (within 15 degrees) is its neighbour there. Only the nearest counts, so a
fill never reaches across a third way. Same kind, same width and lying on the way itself
is a tile-seam copy, neither a neighbour nor in the way. A neighbour is beside the way
when:

- its kerb is within 3m on the ground, 6m on a structure, or 2.5m between a pavement and
  a road deck;
- both are at grade, or both structural with kerbs within 0.6m in height;
- the middle of the gap is off every building and out of the water (ground only).

The 2.5m deck limit is from Tegelbacken: at 6m it laid a gravel slab between two ramps of
the interchange. The 6m deck limit is from the cache: road decks side by side either
overlap or have kerbs within 2m of each other, and the next pairs out stand 10m apart.

Consecutive stations make a run, split where the run changes between ground and
structure. Each run becomes a fill from one inner kerb to the other, reaching 0.4m under
each (more than the railings' 0.3m inset).

- **On the ground**, the fill is laid by the junction patches' `PatchBuilder`, now
  exported, so it drapes over landuse banks the same way. It is drawn under both ribbons
  (`over` in `orderRoadDrawing`), in the lower of the two styles, so both kerbs paint over
  its edges. Where it joins a path it is a pavement.
- **Where the two part**, it ends in a notch, the paved gore of a fork with the verge's
  nose pointing back into it.
- **Ground fills** are laid in long quads between the sections their edges bend at, not
  one quad per station. One quad per station was most of the plan's cost.
- **On a structure** it is a slab of the decks' own depth (0.4m), 2cm under their
  surface, with an end wall at each end. The decks draw over its edges, and the two never
  fight for depth.
- **Its top surface goes into the elevation queries** (`attachRoadSurfaces`, below). That
  is what takes the railings off the inner kerbs (a post over another deck is a
  junction), and what physics stands on in the gap (the ground-height callback reads
  these queries). It also gets deck colliders.
- **Furniture and trees** keep off every fill (`PavementOccupancy.pave`).
- **A median** between two opposite one-way carriageways of a street or main road, over
  20m or more, paints a solid double line. Under 20m it is two ramps of an interchange
  passing. A motorway's carriageways already paint an edge line each side of the median.

Ground fills are planned within the building draw distance only; decks are filled at any
range. Planned out to the junction patches' reach, ground fills cost the Sergels Torg build
47% (2.94s against 2.01s), for verges a pixel wide under the fog.

## 2. One-way lanes and the median line (`roadStyle.ts`)

`aRoadPaint` is two components now: the paint weight it was, and a lane layout
(`ROAD_LANES`):

- `style`: the style's own layout.
- `oneWay`: no centre line, lanes counted across the whole width like a motorway's.
- `median`: a solid double line down the middle and nothing else, no wheel tracks.

Ribbons of one-way ways (OpenMapTiles `oneway`, already on `WorldRoad`) use `oneWay`.
`roadMarkingLines` takes the layout too, so the TypeScript mirror of the shader still
says what is painted. Every producer of road geometry writes the attribute: ribbons,
`PatchBuilder` and the slab fills.

## 3. Decks side by side stand at one height (`roadElevationProfile.ts`)

Tagged bridges of one layer with kerbs within 6m, running parallel, are partners
(`sideBySideDecks`). Every lift the builder gives a deck goes to its partners at the two
vertices of the stretch beside it: its own lift as a bridge, and each crossing's
clearance. The ramp relaxation then carries both out to street level.

The first version propagated partner heights inside the ramp relaxation, as junctions
are. It chained through every carriageway, slip road and pavement of the interchange at
Centralbron's north end and stood the whole bridge 7-10m up, where its tallest crossing
wants 4.9m. One hop is what one bridge drawn as several ways needs. Centralbron's two
carriageways now both stand at 4.9m over the street, and at 2.27m elsewhere.

## 4. Fill surfaces in the elevation queries (`attachRoadSurfaces`)

Surfaces attached to a profile map before its first query are filed in the same point
index as the decks. They are not grown by a query's margin, since a fill already reaches
under the decks either side. Their id is no road's, so a railing asking past its own deck
still finds them. The world build now plans corridors before preparing the query indexes
for this reason.

## 5. Tile-seam copies cut at the seam (`maplibreProvider.ts`)

`clipToOwnTile` cuts each road copy to its own tile's extent, on every side where the
tile across that edge is among the fetched features. A side whose neighbour was not
fetched keeps its buffer, since there is no other copy to meet. A way that leaves its tile
and comes back is cut into pieces, and the first keeps its old id. Smoothing keeps
endpoints, so the two copies meet at the seam within the tiles' own quantization.

Gamla Stan went from 24 263 roads to 23 099. The bus routing tests that run on the
cached tiles, `openingRide` and `tileSeamRouting` included, all still pass.

## 6. Width tapers (`roadJunctions.ts`)

A node where exactly two ways end, carrying straight on (within 25 degrees), with one
wider by 0.8m or more, gets a taper patch. It runs from just inside the wider way to the
narrower one's kerbs over 4m per metre of step on each side, 4-14m and never more than
60% of the narrower way. It is eased at both ends, drawn as the wider way and over both
ribbons, and both ends lose their dissolving stub.

## Trade-offs and things left undone

- One-way ways are still drawn at full two-way width, so a divided road's carriageways
  overlap by up to 7m. Where they overlap, one's inner edge line and kerb grime run
  across the other. Narrowing them would move them off the mapped centrelines that
  physics and routing stand on.
- Water and landuse polygons are not cut at tile seams. The shore band still draws a pale
  line across the water along each tile edge, which is visible from every bridge.
- Ground fills stop at the building distance (see 1). Lifting is one hop (see 3), so a
  bridge drawn as three ways can still show a step between the outer two.
- The interchange north of Centralbron is still a tangle of ramps at odd heights. Fills
  join the slip roads where they run within 6m of each other, which tidies some of it.

## Verification

Build benchmark (`pnpm perf:build -- --location <name> --runs 2`, second build):

```
              before                       after
Gamla Stan    1535ms, worst 47.8ms         1401ms, worst 50.0ms
Sergels Torg  2005ms, worst 63.9ms         2152ms, worst 53.0ms
```

Before and after renders at Centralbron, Strömbron, a divided secondary road at
18.0813E 59.3183N, pavements at 18.0565E 59.3200N and the Tegelbacken interchange.

```
pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 169 files, 2086 tests passed
  test:e2e      # 26 passed (9.8m), software WebGL, NACKA_E2E_CHROMIUM set to the
                # preinstalled Chromium (the pinned headless shell is not installed here)
```

## Follow-ups

- Cut water and landuse polygons at tile seams too, or keep the shore band off a
  polygon's tile-clipped edges.
- Mirrored in `docs/TODO.md`: the overlap of full-width one-way carriageways, the
  ground-fill radius, one-hop lifting.
