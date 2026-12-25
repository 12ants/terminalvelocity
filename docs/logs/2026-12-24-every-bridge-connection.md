# Every bridge connection on the map

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 160)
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
  tried again turned, which mostly does it, and cut in two only if none of five ways round does
  (`roadSurfaceMesh.ts`, `halvesOf`). Cutting first was tried: the cut's corners are on no neighbour's
  outline, and left a slit a car's wheel fell through in the survey.

The rule is the same for both: what is laid is checked against what was asked for. It holds for every
surface that goes through there, on the ground and off it.

## Ramps that ended in the air

Where the map puts a ramp's end a step off the road it runs into, the two shared no node. The ramp
then kept a bridge's clearance over the road it joins: at Globen it ended 5 m up, closed off with a
parapet. `roadCurves.ts` already puts a side street's end on the road it ends on; it now does so for an
end within 1.5 m of another road, whatever layer the map gives either, as long as both are on the ground.

Joining every such end was too much, and the driving survey said so: 2,700 ends in six places, a dozen
of them new bumps. Left where the map has them are ends that

- lie along the other road (within 20 degrees), as a slip road does;
- are within 7.5 m of the other road's own end, where the two are arms of one junction;
- are within 20 m of where the other road goes onto a bridge. Held to the ground there, the street near
  Ropsten had no way left to climb, and lay without a railing on the brink of the motorway under it.

An end that shares a node with a road of another layer is also left, as before: joining those only made
a ramp at Sickla worse.

## Stubs of pavement

A deck's sidewalk under 25 m is laid only where it carries on at both ends, as across a short bridge
(`bridgeDecks.ts`). Between two roads that meet a ramp it was a slab in the lanes.

## Hatched areas

`hatchedAreas.ts`: what is asphalt between the edge lines of two one-way roads that run on together,
and belongs to neither, is hatched with chevrons that point at the traffic. The surface closes gaps
under 5 m, so every slip road has such a wedge, and it read as a lane that ran out. The same on the
ground and on decks, planned once per wedge from the road on its left. Only roads with edge lines
(motorways and trunk roads) have them.

## Verges and banks

`VERGE_COLOR`, `BANK_COLOR` and the pavement's verge blend go through `muteColor` like the ground beside
them (`mutedPalette.ts`), which came with the land use that blends.

## Trade-offs and things left undone

- Where two decks part at different heights there is no asphalt between them and nothing to hatch:
  the parapets' blunt nose at Liljeholmen (local -8964, 576) is as it was.
- A slit of 2 cm runs along a joint near a deck's end at local -10092, -2658, as on `main` before.
- A street's pavement still meets a deck's sidewalk with a seam of about 1 cm (4 cm along its outer
  side at Skanstull), seen as a thin dark line close by.
- Two ends are still in the air, both left by the rules above: 4 m at local -7308, -3012 (a street
  that ends by the other's end) and 1 m at -2963, -6063 (by the bridge near Ropsten).
- A street level with the ground on the brink of a cutting has no railing toward it, where it lies over
  the cutting's edge: the parapet there is left out as on a road that crosses. None is known on the map
  now, but nothing prevents one.
- The 13 kerb jumps at ramps from the pavement survey are untouched.

## Verification

- The survey of every connection, before and after: 7 holes to 5, of which the two in the asphalt are
  the ones gone. The other 5 were mapped at half a metre: asphalt all through, the script
  having walked off the side of the road, but for the seam at -10092, -2658 (above).
  This was run before the joins were narrowed and the turned triangulation; the two holes and the six
  raised ends were checked again after.
- Road survey of 40 places as played, 426 km, `main` against the branch: jolts 149 to 144, off grade 13
  to 12, all other counts the same but short clearances (10 to 13, of 0.1 to 1.7 m, where joined roads
  meet at a bridge) and leaning metres (5,117 to 5,478).
- `pnpm check`: lint without errors, types clean, 4,641 unit tests passed, 3 skipped.
- `@lean`: 11 passed, 0 failed.
- Photographs of the same points before and after at Tegelbacken, Globen and near Ropsten, and after at
  Sickla and Grondal.
