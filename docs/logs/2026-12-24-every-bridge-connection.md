# Every bridge connection on the map

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

"Survey more bridge connectors and improve the render rules", and before it "continue to fine tune the
rendering of roads, bridges". Read as: look at every place a bridge or a ramp carries on into another
road, not the 40 usual places, and turn what is wrong into rules.

## The survey

Every tile of the committed map, 1,100 connections: each one walked 16 m either side of the joint on
the surfaces as drawn, looking straight down for places with no road under them, for steps, and for
the edge of the road jumping. The twelve worst were photographed. A second pass listed every raised
road end that joins nothing. Both were scratch scripts and are not in the repository. Most of the
steps it counts are parapets that stand within the width of a lane that merges, not steps in the road.

## Holes in the asphalt

A deck's outline is cut across its ways into pieces, and each piece into triangles. Both steps could
lose some and say nothing:

- **A piece with itself for a hole.** Where several cuts and the outline cross within centimetres,
  the clipper gave a piece its own outline again as a hole. At Tegelbacken a hole the size of a car
  stood in the middle of a junction. `partitionPolygonsJob` now adds up its pieces, and lays whatever
  they leave out (`wholeOf`, `polygonOps.ts`).
- **A piece whose holes touch.** The triangulation could not make it out and left a corner bare:
  water seen through the tram bridge at Djurgarden. A piece whose triangles do not add up to it is
  cut in two and tried again (`roadSurfaceMesh.ts`, `halvesOf`).

The rule is the same for both: what is laid is checked against what was asked for. It holds for every
surface that goes through there, on the ground and off it.

## Ramps that ended in the air

Where the map puts a ramp's end a step off the road it runs into, or gives the ramp a layer of its
own there, the two shared no node. The ramp then kept a bridge's clearance over the road it joins: at
Globen it ended 5 m up, closed off with a parapet. `roadCurves.ts` already puts a side street's end
on the road it ends on; it now does so for an end within 1.5 m of another road on the ground, and
whatever layer either has, as long as neither is a bridge or a tunnel. What passes over is still
left alone.

## Stubs of pavement

A deck's sidewalk under 25 m is laid only where it carries on at both ends, as across a short bridge
(`bridgeDecks.ts`). Between two roads that meet a ramp it was a slab in the lanes.

## Hatched areas

`hatchedAreas.ts`: what is asphalt between the edge lines of two one-way roads that run on together,
and belongs to neither, is hatched with chevrons that point at the traffic. The surface closes gaps
under 5 m, so every slip road has such a wedge, and it read as a lane that ran out. The same on the
ground and on decks, planned once per wedge from the road on its left. Only roads with edge lines
(motorways and trunk roads) have them.

## Trade-offs and things left undone

- Where two decks part at different heights there is no asphalt between them and nothing to hatch:
  the parapets' blunt nose at Liljeholmen (local -8964, 576) is as it was.
- A street's pavement still meets a deck's sidewalk with a seam of about 1 cm (4 cm along its outer
  side at Skanstull), seen as a thin dark line close by.
- The 13 kerb jumps at ramps from the pavement survey are untouched.

## Verification

VERIFY
