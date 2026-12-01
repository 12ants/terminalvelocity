# Water drawn as one sheet across tile seams and the polygons the map splits it into

Date: 2026-10-29
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Push then continue", after
[`2026-10-29-roads-junction-clusters-ramps-merges.md`](2026-10-29-roads-junction-clusters-ramps-merges.md).
That round was already pushed, so this one went looking for the worst of what was still
wrong around the roads and bridges. The standalone viewer rendered six places that earlier
rounds had not looked at: Slussen, Vasabron, Djurgårdsbron, Sickla, Hornsgatan and
Djurgården.

The roads held up. The water beside the bridges did not. At Centralbron:

- a pale straight line, the shallows wash with foam on top, crossed open water at every
  tile seam;
- a second such line ran parallel to it, 39m away;
- the water between the two lines was a darker band;
- a pale diagonal line ran down the middle of Strömmen.

Every bridge looks down on these.

## What was wrong

Each tile carries its own copy of a polygon, ~19.5m past the tile's edge, as it does a
way's (round 1 cut those). Three things followed:

- **A darker band.** Water is drawn at 0.9 opacity, and less looking straight down (about
  77%), over the ground plane. Where two copies overlapped, the ground showed through 5%
  instead of 23%: a darker band 39m wide at every seam.
- **A shore across open water.** `buildShoreBands` laid shallows (7m) and foam (1.6m) along
  every edge of every ring, so each copy's edge out in the other copy's water was a shore.
- **A shallow line in deep water.** The depth model shelves the bed to nothing toward the
  nearest edge, so along each copy's edge the lake could be waded across.

The map also splits one stretch of water into several polygons. Some share an edge, and
some overlap: the diagonal line at Centralbron is the edge of a small polygon lying over a
bigger one. Both kinds drew the same false shore, and an overlap drew the same darker
patch.

Measured on the shipped tiles, by testing a point half a metre beyond each edge:

- Around Gamla Stan, 29.6km of the 122.8km of water edges had water beyond them. 26.7km
  of that was tile buffer edges, 45 edges were shared exactly with another polygon, and
  the rest lay inside an overlapping polygon.
- Around the start, the same was 22.1km of 102.1km, nearly all of it tile buffer edges.

## 1. Water cut at its own tile edge (`clipRingToOwnTile`, `maplibreProvider.ts`)

Each ring of a water polygon is clipped to its own tile, on every side where the tile
across that edge was loaded too. That is the same rule as `clipToOwnTile` for ways: a side
whose neighbour was not fetched keeps its buffer, since no other copy is there to meet.

- It is Sutherland-Hodgman, one side at a time, in degrees.
- Each output edge records whether it runs along a cut. A polygon that leaves the tile and
  comes back is joined along the edge itself, and that join is a cut too.
- Rings stay closed, first point repeated last, as the tiles hand them over.
- A copy lying wholly past its own tile's edge is dropped, since the next tile has it.
  That is 5 of 130 water polygons around Gamla Stan and 15 of 146 around the start.

**Landuse is not cut.** The terrain takes the tallest polygon under a point, so two
overlapping copies of a park stand as one. Cut copies would each bank down to the seam,
a groove along every tile edge, and roads draped over the ground would dip into it.

## 2. Seams, not shores (`WorldArea.seams`)

Water areas carry an optional per-ring array of edge flags: edge `i` runs from vertex `i`
to the next, and `true` means more water lies beyond it rather than a shore. Two sources
set the flags:

- **the cut edges from section 1;**
- **`markInnerWaterEdges`**, which runs after every feature has been absorbed. It flags an
  edge when a point 0.5m beyond its middle lies in another water polygon. "Beyond" comes
  from the ring's winding: outside an outer ring, into a hole's island. So the test never
  tests a polygon against itself. Polygons are boxed first.

The general test covers shared edges and overlaps alike. It replaced a first version that
matched shared edges by their exact vertices, which missed the overlaps, the diagonal at
Centralbron among them.

Around Gamla Stan, 66 of 125 water polygons now carry seams: 199 edges, 28.6km of
119.4km. Around the start it is 42 of 131 polygons: 92 edges, 22.3km of 101.6km. The pass
costs a few tens of milliseconds a load: the provider's warm load at Gamla Stan took
358-400ms, against 346-349ms before.

## 3. What reads the seams

- **The shore bands** (`buildShoreBands`, `threeWorld.ts`) lay no quad along a seam.
  - Where a shore meets a seam, `endBandsOnSeams` moves the band's inner corner onto the
    seam, so the band reaches its full width right up to it.
  - The mitre went in along the bisector instead. At a shore crossing a tile seam square
    on, each copy's shallows stopped 7m short of the seam: a 14m gap in the wash at every
    crossing.
  - Where two seams meet, at a tile corner, the corner keeps its mitre: no band is drawn
    there either way.
- **The depth model** (`waterIndex.ts`) measures to the nearest shore edge only
  (`distanceToShore`), so open water runs on at full depth across a seam.

## 4. Each pixel of water drawn once (stencil)

Cutting removes the overlaps at tile seams. The polygons the map overlaps remained a darker
patch with a hard edge, north-west of Centralbron and along the diagonal there.

The water material now draws only where the stencil is not yet 1, and sets it to 1 where
it draws, so the first sheet to reach a pixel is the only one blended there.
`WORLD_RENDERER_PARAMS` asks for a stencil buffer (three no longer does by default), and
the game's canvas, the World Editor and the viewer all spread it.

This is safe for one reason: the sheets are flat and level with each other to within
centimetres. Two of them overlap on screen only where they overlap on the map, so a nearer
pond can never be refused by a lake behind it. Nothing else in the scene uses the stencil,
and three clears it every frame. Fragments behind something opaque fail the depth test and
leave it as it was.

## Trade-offs and things left undone

- **An edge is judged at its middle.** One only partly over another polygon is wholly a
  shore or wholly a seam.
- **Two copies of one lake can stand at different heights.** Each takes the tallest ground
  under its own vertices (`waterSurfaceHeightAtIndexed`), and cut at a seam they no longer
  share them. No step showed at any seam rendered.
- **Which sheet draws a pixel is whichever reaches it first.** Their heights differ by
  centimetres at most, so nothing visible rides on the choice.

## Verification

Before and after renders against the previous commit:

- Centralbron from above and from the bridge deck;
- the channel north-west of it from 200m up;
- Vasabron, where the one straight pale line turned out to be a real quay edge, unchanged.

At Centralbron the seam lines, the band between them, the diagonal line and the darker
overlap are gone, and the water reads as one sheet. The six surveyed places showed
nothing new wrong with the roads.

Each new test was checked against a mutation of the code it covers: no clipping, no
inner-edge pass, bands laid along seams, bands mitred into seams, and a bed shelving at
seams. Each fails the test written for it. A first version of the band test, a lake cut on
one side only, passed with the bands laid along the seam: the corners moved onto the seam
leave such a quad no area. The test now cuts the lake at a tile corner.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 169 files, 2111 tests passed
  test:e2e      # 26 passed (9.7m), software WebGL, with the stencil buffer now asked for
```

## Follow-ups

- Judge an edge only partly over other water along its length, not at its middle.
- Give every copy of one water feature the same surface height.
- Mirrored in `docs/TODO.md`.
