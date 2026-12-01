# Design: one road surface instead of many strips

Date: 2026-11-11
Status: approved in session ("Rewrite, build it through"), built on
`claude/road-network-seamless-mzydil`.

## The request

"Improve the generation of the roads, bridges, sidewalks etc so they look seamless and
natural, especially when roads meet, intersect, merge or interact in any way. It is
important that they look like one continuous network. The look of the roads is more
important than the data they are drawn from. Ease of drivability is important.
Roundabouts and junctions need to look natural. Sidewalks, pavements and pathways should
blend in with their surroundings. The CPU cost to render this should be as low as
possible. Big rewrites are ok. Cover any type of road scenario and go for simplicity
rather than complexity. Merge lanes, have less railings on bridges, and unify the road
texture so merging lanes share a surface." Every type of road.

What success looks like: driving through any junction, roundabout, merge or bridge
approach, the asphalt is one surface with rounded kerbs, no strip ends, no translucent
tips, no shade steps and no line crossing a lane; sidewalks follow the kerb round every
corner; a bridge has railings on its outside only.

## What is there now, and why it cannot get there

Every mapped way is its own ribbon. What makes ribbons look like a network is layered on
top: junction patches (`roadJunctions.ts`, 1386 lines), fills between parallel ways and
paint fades at merges (`roadCorridors.ts`, 946), shade ramps into compound junctions, tip
dissolves, a fixed draw order per road, and a pavement prober that walks stations along
every kerb asking what is in the way (`pavements.ts`, 1729). Each is a special case of
"two ribbons overlap here", and each new arrangement of ways needs another.

Rendered from the committed tiles on 2026-11-11 it still fails where the request says it
matters: roundabout arms are cut square into the ring with their tips smeared over the
pavement; every slip road paints its own edge lines across the lane it merges into;
pavements have notched kerb lines and slivers of lawn; railings stand between adjoining
decks and down the inside of every ramp.

## The design

Overlap is the problem, so the surface is built without any: **the carriageway is the
union of the ways, as one polygon.**

### 1. Surface polygons (`roads/polygonOps.ts`, `roads/roadSurface.ts`)

Pure geometry, no three.js, sliced per tile.

- Each at-grade way becomes a polygon of its own width (round joins and ends). All of
  them in a tile are unioned and then *closed*: grown by `CLOSE` (3 m) and shrunk by the
  same. Growing merges what is nearly touching; shrinking puts the kerbs back where they
  were, except that every inside corner now has a 3 m radius and every gap under 6 m is
  gone. That one operation is the junction corner, the roundabout's splitter sliver, the
  merge gore, the fill between split carriageways, the bend's outside corner and the taper
  into a narrower street.
- Four layers, each unioned on its own: `carriageway` (every drivable class and slip
  road), `paved` (city footways), `gravel` (paths, tracks), `pier`.
- `sidewalk` = (carriageways that take a pavement, grown by their pavement width, closed)
  minus `carriageway`, plus `paved`. One band with a rounded corner at every junction and a
  ring round every island. The built-up rule (`PAVEMENT_MIN_DENSITY`) and
  `takesPavement` still decide which stretches of which streets get one.
- Tiles are 128 m. A tile takes the stretches of each way within its padded box, and the
  result is clipped to the box, so neighbours meet on a shared straight edge with the same
  vertices.
- The clipper is `clipper-lib` (pure JS, integer coordinates in centimetres). It is the
  only new dependency; a hand-written polygon union is the opposite of simple.

A way that grade separation lifts or digs (it has a `RoadElevationProfile` that leaves
grade) is not a polygon: its lifted stretch stays a deck ribbon on its own heights, which
is what physics stands on. Only its at-grade stretches join the union.

### 2. Laying the surface on the ground (`roads/roadSurfaceMesh.ts`)

Each tile's polygons are triangulated and every vertex put at the road's grade
(`roadGradeAtXZ`). An edge whose middle is off the ground by more than 2 cm is split, the
decision keyed by the edge so both triangles on it agree and no crack opens; over flat
ground with no landuse bank under the triangle nothing is asked at all. With real
elevation the result goes through `drapeOnLatticeJob` like every other ground layer.

The carriageway is one material for every class: the existing road shader with its
markings unpainted, so its grain and sheen are unchanged and a motorway slip joining a
street does not change grey. Wheel tracks and kerb grime go: they were functions of a
ribbon's own width, which a shared surface does not have.

### 3. Markings (`roads/roadMarkings.ts`)

Paint is geometry of its own, thin strips a few millimetres over the surface, in one draw
call. Per way: a dashed centre line on a two-way main road, dashed lane dividers where
there is room for more than one lane a side, a solid edge line each side of a motorway or
trunk carriageway. One rule decides where any of them is drawn: **a line is painted only
where no other carriageway covers it.** A centre line therefore stops at a junction, a
slip road's edge line stops where it reaches the lane it joins, and nothing is painted
through a roundabout arm's mouth, without any case for junctions, merges or roundabouts.

### 4. Sidewalks, paths, and what stands on them

- The sidewalk mesh is the `sidewalk` polygon with its kerb-side vertices `KERB_HEIGHT`
  over the road and its back vertices just over the ground, so the paving falls away from
  the kerb and ends level with what is behind it instead of on a step. A granite-coloured
  face stands along the carriageway. Paved footways are part of the same polygon, so a
  footway leaving a street is the same paving carrying on.
- `PavementIndex.topAt` (what a walker, a lamp or a bench stands on) is answered from the
  sidewalk triangles. `PavementOccupancy` is paved from the carriageway polygons instead
  of junction fans.
- Zebra crossings are kept and laid on the new surface.
- Still not a collider: a car rolls over a kerb as it does today.

### 5. Bridges

- Decks keep their per-way slab on the profile's heights, and the slab between adjoining
  decks, so physics is untouched. They take the unified asphalt and the strip markings, so
  no edge line crosses a deck where a slip joins.
- Railings stand only on a deck's outside: not where another deck or a slab between decks
  continues beside it within the 6 m a gap is filled across, and not until the deck is
  `RAILING_MIN_LIFT` off the ground, so a ramp on an embankment has none.

### 6. What goes

`roadJunctions.ts` (patches, end caps, joins, shades, draw ordering), the ground half of
`roadCorridors.ts` (fills, merges, overlap bands), the tip dissolve and paint fade paths
of `buildRoadGeometry`, the in-shader lane markings, `pavements.ts`'s station prober and
strip mesh, and their tests. `roadElevationProfile.ts`, piers, colliders, signals, bus
stops, lamps and path links stay.

## Costs

- **Build:** measured on the Nacka snapshot in Node, about 2 ms a tile for the carriageway
  union before tuning, in slices of a tile. It replaces junction planning (560-840 ms),
  corridor planning and the pavement prober (a quarter of a street-layer rebuild).
- **Draw:** fewer triangles (no ribbon overlap, no patches drawn over ribbon ends), no
  blended overdraw at junctions, one material for all asphalt, markings in one call.

## Testing

Unit tests for the polygon wrapper, the planner (a crossroads is one polygon with rounded
corners; a divided road's gap closes; a tile seam matches), the mesh (heights, splitting
over a bank), the markings rule and the sidewalk index. `pnpm check`, `pnpm test:lean`,
`pnpm perf:build` before and after, and renders of the same roundabout, junction and
bridge as before.

## Not in this change

- Kerbs as colliders, and dropped kerbs at driveways.
- A deck as one unioned slab (the per-way slabs and the slab between them already read as
  one once the paint no longer crosses them).
- Lane arrows, stop lines, give-way triangles.

## As built (2026-11-16)

Where what was built departs from the above; the reasons are in
[`../../logs/2026-11-16-unified-road-surface.md`](../../logs/2026-11-16-unified-road-surface.md).

- **`CLOSE` is 2.5 m**, so corners have a 2.5 m radius and gaps under 5 m close. At 3 m a
  six-metre median was paved over with its lamps and trees.
- **Strips are mitered**, not round-joined; only their ends and what the closing rounds
  are arcs.
- **Small traffic islands are paved over** (a hole of at most 120 m² that fits in 16 m and
  is not round), which the spec did not have.
- **The surface is partitioned along the banks' contours before it is triangulated**,
  rather than triangulated and then split where the ground bends, and a last pass lifts
  what still sags.
- **Adjoining decks are one sheet** (`bridgeDecks.ts`): one outline, one slab, heights
  blended across its ways, railed on its outline only, and physics stands on it. Section 5
  and the second item of "Not in this change" describe the per-way slabs this replaced.
- **No pier layer.** Piers stay ribbons.
- **Gone with the prober and not rebuilt**: deck sidewalks, dropped kerbs and tactile
  paving, lowered kerbs across driveways, turning circles, the median's double line.
- **Build cost**: the first build went from 1733 ms to 2439 ms at the start location; a
  streamed rebuild's street layer from 1975 ms to 1033 ms.
