# Landuse drawn over itself by level; no coplanar faces at kiosks and filling stations

Date: 2026-12-16
Branch: `claude/adoring-fermat-qw28t2` (open)
Worktree: none (in place)

## Scope

"Fix z fighting in ground and at kiosks/gas stations."

1. The ground: landuse flickering against landuse.
2. Places (filling stations, kiosks, shops, diners): boxes of the shell, the forecourt and
   the fittings flickering against each other.

## Ground: landuse levels and a pull in metres

The order landuse is drawn over itself in (2026-12-15) was the log of each polygon's area,
spread over `5e-5` of `vFragDepth`, about 106 depth units for the whole range from 10 m² to
10 km². Two overlapping polygons within about a third of each other's size were under a
depth unit apart. Measured on the Nacka snapshot (1949 landuse polygons): of the 2783
pairs whose sample points lie in each other, 366 were under 5 depth units apart (two
pitches of 472 and 508 m², a playground mapped twice at 168 m², grass along an industrial
polygon of nearly its size). Those are what still flickered.

Two changes:

- **Levels** (`terrain/landuseLevels.ts`). Per snapshot, sorted largest first, each polygon
  gets one more than the highest level of any larger polygon it overlaps, up to
  `LANDUSE_MAX_LEVEL` (7). Overlap is tested with up to 48 edge midpoints of each ring,
  each stepped 0.5 m inward. Tested on the edge itself, neighbours that share an edge
  counted as overlapping, chained up a level each and filled the top level (50 polygons at
  level 7 in Nacka); stepped in, the largest level in Nacka is 6 and no truly overlapping
  pair is within half a level. 60-75 ms for Nacka's snapshot, once per snapshot (cached on
  the `WorldData`), sliced by points walked (`POINTS_PER_YIELD`). `landuseOrder` is now
  `(level + 0.9 * size order) / 8`: the size order only separates pairs the samples missed.
- **`LANDUSE_PULL`** (`render/depthBias.ts`). The pull was a fraction of the distance
  (`DEPTH_BIAS.surface` plus the order), which is about a millimetre at 10 m: as much as two
  flush surfaces from different triangles disagree by in float rounding near the camera. It
  is now in metres, like the roads' `GROUND_SURFACE_PULL`: `min(0.0006 d, 0.025) + 0.00002 d`,
  scaled from 0.25 (bottom of the order) to 1 (top). One level is about a twelfth of it:
  0.5 mm at 10 m, 2.5 mm at 100 m, 4 mm at a kilometre, never fewer than about 9 depth
  units at the far plane. It stays under `GROUND_SURFACE_PULL` at every distance to the far
  plane (tested), so roads, pavements and platforms still draw over landuse. It stays under
  the 4 cm pitch lines out to 400 m.

## Places: faces in one plane

Seen under SwiftShader at the Nacka Ingo station: two frames with the camera moved 1 cm
apart differed in brown patches along the foot of the shop's walls. The floor slab
(`plinth`) was exactly the shop's footprint, and the walls stretched down as far, so their
outer faces were one plane. A test now checks every place layout (18 sizes, 3 kinds): no
two unturned boxes in different colours may have faces in one plane, facing the same way
and overlapping, unless the face is inside another box. It found, besides the slab:

- the front and back walls' lining (dado and plaster) ran the wall's whole length, so its
  ends stood 2 cm out of the side walls' outer faces at every corner (now the room's width);
- the roof's sides lay in the walls' outer faces and its top in theirs (inset by `COPLANAR_GAP`, 1 cm);
- the pump's colour band shared the pump's top (now 1 cm over it);
- the back door's kick plate shared the door's ends; the side parapets ran under the ends of
  the front and back ones; a gondola's spine shared its shelves' ends;
- cigarette packets behind the till could land on one another (now one a slot).

Ground marks on the forecourt (oil stains, hoses lying down) and the canopy's light pools
were level boxes and quads on sloped ground, under it at one end. They now lie along the
slope (`PlaceBox.onSlope`, `slopeTiltAt` in `placeMesh.ts`), and the stains stand 3 cm up,
over the most the landuse under a station is pulled toward the camera.

## Trade-offs and things left undone

- Landuse is pulled further toward the camera than before at distance: up to 2.5 cm plus
  2 cm a kilometre, at the top of the order. Anything unbiased lying on landuse lower than
  that is covered from far enough away (pitch lines from past 400 m).
- Overlap is found from samples, not exact: two polygons crossing in a sliver no sample
  lands in share a level and are only kept apart by the size order, as before.
- Polygons stacked more than 8 deep on one spot share the top level.
- The island and pump boxes still stand level on sloped ground (they are 20 cm and more,
  so they sink, they do not flicker).
- Water still takes `DEPTH_BIAS.surface`, under the landuse wherever the two overlap, as before.

## Verification

```
pnpm check      # lint, typecheck; Vitest 342 files: 4029 passed, 3 skipped
pnpm test:lean  # see below
```

Real renderer (SwiftShader, `?dev=1`, freecam via the tunnel bridge): the station from
three viewpoints, two frames 1 cm apart each, before and after. The wall-foot patches are
gone and what differs is edge pixels. An aerial view of the same roads and landuse looks
as before.

## Follow-ups

- If anything else flat is laid on landuse without a pull of its own (decals, markings),
  it has to stand over `landusePullAt` at the distances it is drawn at.
