# Door paths

Every door should connect to the road network. Part of the [backlog](README.md);
anything finished moves to [`PROGRESS.md`](../PROGRESS.md) and gets a `logs/` entry.
Planned 2026-11-17. Stages one (door choice, wider pavements) and two (footpaths) were
built the same day ([`logs/2026-11-17-door-paths-stage-one.md`](../logs/2026-11-17-door-paths-stage-one.md),
[`logs/2026-11-17-door-paths-stage-two.md`](../logs/2026-11-17-door-paths-stage-two.md)):
`roads/walkableIndex.ts`, `roads/doorPaving.ts`. "Where it stands" below is the state
before them. Stage three (stairs, the windows' ground line) followed on 2026-11-18
([`logs/2026-11-18-door-paths-stage-three.md`](../logs/2026-11-18-door-paths-stage-three.md)).
What is left is in "Order" below.

## Where it stands

- **A guessed door ignores the street.** A mapped `entrance` node snaps to a wall within
  2 m; without one, the door is centred on the longest eligible wall
  (`buildings/doorPlacement.ts`, `selectBuildingDoors`), which is as often the courtyard
  or the back garden as the street.
- **Doors are chosen too late for the roads to see them.** The choice is made inside the
  facade record (`buildings/facadeRecords.ts`), solved lazily per building in facade
  range. The road stage (`linkPathEndsJob`, `repavePaths`, the surface plan) runs without
  knowing where any door is.
- **Pavement width is a constant per class**: 4.4 m, 6.2 m on main roads, 2 m on living
  streets and service roads (`roads/pavements.ts`). The sidewalk is the carriageway runs
  and paved footways grown by that width, joined and closed (`planTileSidewalkJob`,
  `roads/roadSurface.ts`).
- **A stoop stops at three risers** (0.48 m, `buildings/doorstep.ts`), and mapped `steps`
  ways are drawn as flat paths.
- **Buildings stand on the ground at their centroid**, so with Hills at Real a downhill
  door is above the ground and an uphill one below it.
- **The map's own door links are dropped**: `service=driveway`, `alley`, `yard` and the
  rest of `SERVICE_CLUTTER` never reach the world (`roads/roadStyle.ts`).
- **Paths a few metres short of a street are already carried on to it**
  (`roads/pathLinks.ts`, up to `LINK_REACH`, 6 m), with the paving run and kerb at the
  join. Door links reuse that rather than joining streets themselves.

In the dense city the pavement already runs up to the facade and a step lands on it. The
gap is detached houses, blocks set back behind lawns, and courtyards.

## Decisions (2026-11-17)

- **Doors can move.** A guessed door goes on the wall with the best access to the
  network and can slide along it to line up with its link. A mapped `entrance` stays
  where the map has it.
- **Every drawn door gets a link**: main doors, shop doors, and the further mapped doors
  of the `rich` detail.
- **Pavements widen both ways**: along whole frontages to the building line, and per door
  for a door set further back.

## Plan

1. **Choose doors early, and toward the street.** Lift door choice out of the facade
   record into a sliced per-snapshot job, cached like the storefront match, run for the
   buildings within path reach before `linkPathEndsJob`. It returns each door's point,
   outward normal and wall. The facade record reads the same answer, so the drawn door
   and its link cannot disagree. A guessed door's wall is scored by its distance, out
   along its normal, to a pavement, footway or street; party walls are out, and width
   only breaks ties.
2. **Give each door the first link that fits:**
   - **Already connected**: the step's front edge lands on a pavement or footway; nothing
     is added.
   - **Wider pavement**, near a street with a pavement in the built-up city:
     - *along a frontage*: where a row of facades stands within about 3 m behind the
       pavement's back edge, that side's pavement grows to the building line, closing the
       strip of lawn between;
     - *per door*: a short paved run from the step to the pavement, added as a `paved`
       run in the surface plan so the sidewalk band takes it in and rounds it, and the
       pavement reads as widening out to the door.
   - **Footpath**, for doors set further back: a generated footway out square from the
     door for 1-2 m, then a fillet toward the network; kept out of buildings and water
     (the `isOpen` test `pathLinks` uses); door paths within about 3 m of each other
     merge, so a terrace gets one walk along its front with a spur to each door. Gravel or
     paved by built-up density (`repavePaths`); its far end is a loose end
     `linkPathEndsJob` carries on to the street.
   - **Kept driveway**: a dropped `service` way whose end lies within a few metres of a
     chosen door is kept and used instead of a generated path.

   A door more than about 40 m from anything, or boxed in, keeps its step and is counted.
3. **Stairs where the rise is too steep for a ramp.** Where the height from the door's
   floor to the point its link meets the network is steeper than about 1:12 over the
   room available, part of the link becomes a flight: up to three risers is today's
   stoop; longer runs straight out if there is room, else turns to run along the facade
   as a dog-leg, with a landing about every ten risers and the stoops' handrails. Treads
   are stood on through the same lookup as the stoops (`doorstepSurfaceAt`). The same
   flights can then give mapped `steps` ways real stairs. With Hills at 0 this almost
   never fires, so it is tested with Hills at Real.
4. **Measure and test.** A count of doors with no link on the cached Nacka, Gamla stan and
   Södermalm snapshots, before and after, like the one that sized `carriagewayIndex.ts`.
   Vitest cases for the door scoring and each kind of link: frontage, per-door paving,
   straight and bent paths, a terrace merging, a blocked door, a flight on a slope.

## No window below the ground

A building's floor is the ground at its footprint's centroid (`footprintGround`,
`terrain/terrain.ts`); on a slope the plinth and the colliders reach down to the lowest
corner, but nothing reaches up. A facade record knows nothing of the ground along its own
wall, so on the uphill side the hill rises over the floor and the ground-floor windows,
and any door there, are drawn into it. Only with Hills at Real; with no elevation the
ground line is the floor and nothing below changes.

1. **A ground line per wall.** When the facade record is built, sample the ground at the
   wall's two ends (and its middle, on a long wall) and keep the rise over the floor at
   each end. A straight line between them is enough for a wall of a few metres; a wall
   whose middle strays from that line by more than a riser is split for it.
2. **Windows clear it.** A window is drawn only where its sill stands at least 0.3 m over
   the ground line under it; below that the cell is plain wall. The plinth follows the
   ground line up, so a buried stretch reads as a retaining wall rather than as render
   running into the grass. The two rises go to the shader with the wall; mind the
   attribute packing (see [facades](facades.md)), not a new attribute per wall if it can
   be helped.
3. **Doors too.** A door position where the ground stands more than one riser over the
   floor is not eligible, and the door moves to one that is (doors may move). Balconies
   and awnings are already placed from the ground storey up, so they follow the windows.
4. **Measured** like the door links: windows with a sill under the ground, on the cached
   snapshots with Hills at Real, before and after; Vitest cases for a wall on a cross-slope
   and one along the slope.

Raising the floor to the highest corner instead would bury nothing, but it lifts every
hillside building onto a podium and moves its roof, colliders and doorsteps with it; kept
as the fallback if per-wall culling leaves too much blank wall on steep sites.

## Order

1. ~~Early door choice and wider pavements~~: done 2026-11-17. On the shipped tiles round
   five places, doors on something to walk on went from 141 of 720 to 608 of 721. What is
   left over is mostly suburban: doors behind gardens on streets with a verge, or with
   nothing but lawn within 12 m, which are stage two's.
2. ~~Footpaths~~: done 2026-11-17, up to 40 m, merging onto a neighbour's. Doors on
   something to walk on went from 608 of 721 to 685. Of the 36 left, 26 have nothing in
   reach, nearly all in enclosed courtyards: a way through a gateway or under a building
   would need the passages, which the tiles do not carry. **Kept driveways were dropped**
   (2026-11-17, the user's choice). The shipped tiles carry 132 driveways over 90 tiles,
   and keeping them means the provider and `WorldRoad` changing for what a generated path
   already does.
3. ~~Stairs and the windows' ground line~~: done 2026-11-18
   ([`logs/2026-11-18-door-paths-stage-three.md`](../logs/2026-11-18-door-paths-stage-three.md)),
   with the floor kept at the centroid's ground, the doors and stoops adapting, and
   straight stoops up to 12 risers. Left over:
   - ~~dog-leg flights for drops of more than 13 risers (the door is set lower instead)~~:
     done 2026-12-02 ([`logs/2026-12-02-world-and-rendering-pass.md`](../logs/2026-12-02-world-and-rendering-pass.md)),
     with parallel-to-facade dog-leg flights, doorsteps emitted on Performance too, plinth
     cutouts at downhill doors, doorway prop keep-out, and exterior steps on enterable
     `WorldPlace` buildings;
   - ~~mapped `steps` ways as real stairs~~: done 2026-11-20, on real elevation only
     ([`logs/2026-11-20-mapped-steps.md`](../logs/2026-11-20-mapped-steps.md));
   - ~~facades on plots steeper than `WALL_BASE_SINK` (4 m)~~: done 2026-11-19, a stone
     foundation down to the ground under each
     ([`logs/2026-11-19-wall-foundations.md`](../logs/2026-11-19-wall-foundations.md)).
4. Doors that open onto enclosed courtyards (stage two's leftover).

## Costs to watch

- All of it is sliced generator work inside the road stage; the door job yields per
  building like `carriagewaysFor`.
- Per-snapshot caches, not per-rebuild: visibility is re-evaluated up to four times a
  second.
- Grids keyed `row * columns + column`, range-checked before the key is built.
