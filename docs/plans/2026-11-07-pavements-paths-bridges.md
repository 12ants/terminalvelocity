# Plan: pavements, paths and bridge sidewalks

Status: built on 2026-11-07, except 4b, which was dropped (its premise did not hold) and
the deviations listed in
[`../logs/2026-11-07-pavements-paths-bridges.md`](../logs/2026-11-07-pavements-paths-bridges.md).
Written from a read of the code, before the change. Follows item 5 of [`2026-11-07-world-pass.md`](2026-11-07-world-pass.md),
which is built (pavements reach set-back and angled facades, see
[`../logs/2026-11-07-pavements-reach-facades.md`](../logs/2026-11-07-pavements-reach-facades.md)).

The request: "expand and enhance the pavement even more, and make pathways able to blend
with them and make sidewalks able to render on bridges if needed and have pathways on them.
make it look natural and driveable."

The driveable part is left out at the requester's word: vehicles still drive through
the kerb, as they do today. Four items, in the order they should be built:

1. The pavement's height lookup takes a ceiling (prerequisite for 3)
2. Paths blend into pavements
3. Sidewalks on bridges, with paths on them
4. Expand the pavement where it visibly fails today

Dependencies: 1 before 3, since a deck sidewalk puts a pavement over something else and
the index has to be asked from a height. 2 before 3: the deck sidewalk reuses the path
probe and joins from 2. Test
every hilly case with the Hills setting at Real; 0, the flat world, is the default.

Open questions are collected at the end. Each has a recommended default, so building does
not have to wait for an answer.

## What was found

- **Pavements** are planned in `src/world/roads/pavements.ts`:
  - `planPavementsJob` builds one strip of stations per side of every road that
    `takesPavement`.
  - `takesPavement` refuses bridges, tunnels, `layer != 0`, paths, piers and highway style.
  - Stations on an approach ramp are dropped by `surface.lifted` (`roadLiftedAt` in
    `threeWorld.ts:3054`, lift > `ROAD_DECK_LIFT`). The pavement therefore ends at the
    foot of every ramp, with an `END_RAMP` dropped kerb.
- **Heights are ground heights.**
  - `kerbBase` comes from `surface.roadSurfaceAt`, which is `roadGradeAtXZ`, the at-grade
    drape.
  - The back edge comes from `groundAt`, clamped by `MAX_FALL`, `MAX_WALL_FALL` and
    `MAX_RISE`.
  - The merged mesh goes through `drapeOnLatticeJob` with `absolute: true`
    (`threeWorld.ts:3899`), which would pull any deck station down onto the terrain.
- **The walking surface** is `PavementIndex.topAt(x, z)` (`pavements.ts:1190`). It returns
  the highest piece under (x, z) and has no height ceiling. It has two readers:
  - `doorstepSurfaceAt` in `threeWorld.ts:4374`, which filters by `feetY + DOORSTEP_STEP_REACH`;
  - `streetGroundAt` in `threeWorld.ts:3818`, which takes the kerb whenever it stands over
    the terrain. That is where lamps, shelters and benches get their footing.

  Its `grid.anyNear` callback is a closure built on every call.
- **Paths meet pavements in three ways today:**
  - a path across the pavement goes under it, with a dropped kerb and tactile paving;
  - a path alongside, within `ABSORB_NEAR` (3.3m), is taken in to its far edge;
  - anything else is left alone.

  The back edge stands `BACK_LIP` (4cm) over the ground, `PATH_LIP` (7cm) over a taken-in
  footway, and `PATH_CLEAR` (2cm) over a crossing path's ribbon.
- **`linkPathEndsJob` (`pathLinks.ts`)** carries a loose path end on into the street it
  points at, so most paths that reach a pavement cross it to the kerb.
- **The path probe ignores height.** `surface.path` is `roadDirectionAt` over
  `streetSplit().paths`, and `streetRoads()` includes bridges. A footway on a deck over a
  street is seen by the ground pavement under it as if it lay on the ground (taken in, or
  crossing). Nothing has been seen to go wrong from this yet, but item 3 makes it matter.
- **Paved footways** (`PAVED_FOOTWAY_KIND`, by `repavePaths` in `threeWorld.ts:733`) are
  drawn with the road ShaderMaterial, colour `#8a877f`, with no slab pattern. The pavement
  is a `MeshStandardMaterial` with `withPavingPattern`, slabs `0x76746e`. The two are lit
  by different code, so equal hex values would still not look the same.
- **Bridges**
  - Decks are `road.width` wide, the class width from `maplibreProvider.ts:106`: street 8,
    tertiary 8.2, primary 8.8, service 4.5.
  - Railings stand `RAILING_INSET` (0.3m) in from the paved edge (`bridgeRailings.ts`).
  - Colliders and piers are sized from `road.width` (`bridgeDeckColliders`,
    `placeBridgePiers`).
  - The tiles carry no `sidewalk` tag. A footway mapped on a bridge is a deck of its own;
    `sideBySideDecks` (`roadElevationProfile.ts:1551`) gives it the carriageway deck's
    lift.
  - `PAVEMENT_DECK_DEPTH_BIAS` (`roadStyle.ts:757`) exists because such a footway deck
    overlaps a carriageway deck drawn wider than the map's kerbs.
- **Service roads are carriageways to the pavement.** `blocked` covers them, so a pavement
  ends with an `END_RAMP` at every driveway and car park entrance.

## 1. The pavement's height lookup takes a ceiling

Before anything stands a pavement over something else, `topAt` has to answer from a
height.

- `topAt(x, z, maxHeight = Infinity)` returns the highest piece at or below `maxHeight`.
  The range check stays ahead of any cell key (the spatial-grid rule in CLAUDE.md).
- Hoist the `anyNear` callback out of `topAt` while it is open: it builds a closure per
  call, and the person's footing asks it every tick.
- `streetGroundAt` passes the terrain plus a small reach (0.5m) as the ceiling. Otherwise
  a lamp or bench under a bridge with a deck sidewalk (item 3) is stood on the deck.
- `doorstepSurfaceAt` passes `feetY + DOORSTEP_STEP_REACH` instead of filtering after.
- Tests in `tests/world/roads/pavements.test.ts`: two runs stacked in plan answer the
  lower one under a ceiling between them, the upper one with no ceiling, and null under
  both.

Small, and it changes nothing on today's world (no two pavements overlap in plan).

## 2. Paths blend into pavements

### Where they do not today

- **A path leaving the back edge** at an angle. The paving's square-cut back edge and its
  2-7cm lip and outer face run straight across the path. On a paved footway it is grey
  on grey with a seam. On a gravel path it is a slab edge laid across the gravel.
- **A taken-in footway that peels away** at the end of a block. The back edge comes
  straight back in to `nominal`: a step, or a `TAPER` that ignores where the footway
  actually goes.
- **The two greys.** The pavement and a paved footway read as two materials where one
  carries on from the other.

### Approach

- **2a. Throat at a path's mouth.**
  - While stepping out in `openingAt`, note a `CROSSING` hit at the back edge (the path is
    under the edge, not only across the kerb).
  - At those stations:
    - the back edge flares out along the path by up to `MOUTH_FLARE` (about 1.2m), with
      fillets either side of the path's strip, quarter circles of radius about 1m;
    - the paving's top ramps down over the flare to the path ribbon's height plus
      `PATH_CLEAR`. The flare's end stands about 1cm over the ribbon, not `BACK_LIP`.
  - The path's own ribbon is unchanged. Paving over it and ramped to it is what joins
    them, so the road block does not have to know the pavement plan (pavements are
    planned after the road meshes are built).
  - Use the existing `differ` and bisection so the flare's edges land within `REFINE`.
  - Not at a `wall` station, and not past `WALL_REACH_FAR`.
- **2b. A footway peels off.**
  - Where `bridgeAbsorbed` ends a taken-in stretch and the footway is still found further
    out, the back edge follows the footway's outer edge until it is `PEEL_REACH` (about
    2m) past `nominal`, then closes with one fillet.
  - In `smoothOpenings` this is a third case beside the wall and obstacle rules: a path
    station's neighbour that is not on a path is held to the fillet, not to `TAPER`.
- **2c. One surface.**
  - Give `paved` the slab pattern: port the `PAVING_FRAGMENT` joint lines to the road
    shader for the paved style only, keyed on the ribbon's own along and across
    coordinates.
  - Match the colour by measurement, not by hex: render a headless frame at noon and at
    dusk with a paved footway leaving a pavement, sample both surfaces, and tune `paved`'s
    `color` until they match. Record the numbers in the session log.
  - A gravel path keeps its gravel. 2a is the join for it.
- **2d. A path probe that knows height.**
  - `surface.path` returns null where the path's ribbon (`pathTopAt`) stands more than
    `ROAD_DECK_LIFT` over the ground.
  - Fixes the case in "What was found" where a footway deck overhead is taken in or
    crossed by the pavement under it.
  - A test in `pavements.test.ts` with a surface whose path is lifted.
- **pathLinks.** Unchanged. A carried-on end crosses the pavement to the street (dropped
  kerb, tactile) and gets 2a at the back edge. An end it does not carry (not aimed at the
  street, or blocked) that still reaches the back edge also gets 2a. One that stops short
  of the back edge is left as mapped.

### Tests

In `pavements.test.ts`, with the existing fake surface:

- a square path at the back edge widens `outer` either side of it, symmetrically;
- `outerTop` at the path's centre is within 1.5cm of the ribbon;
- a footway diverging at 20 degrees is followed to `PEEL_REACH` and no further;
- a lifted path is ignored.

A Playwright screenshot is not a gate. Take one by hand for the log.

## 3. Sidewalks on bridges, with paths on them

### When a bridge needs one ("if needed")

The tiles carry no sidewalk tags, so it has to be inferred. A side of a carriageway
bridge gets a deck sidewalk when all three hold:

- **Not mapped already.** No path-family deck of its layer runs beside it on that side,
  by the same test `sideBySideDecks` uses (parallel within `SIDE_BY_SIDE_COSINE`, within
  `SIDE_BY_SIDE_DECK_GAP` plus width). Where one does, the map has drawn the sidewalk and
  nothing is added. Factor that search out of `roadElevationProfile.ts` so both callers
  share it.
- **The street has one.** A ground pavement run on that side ends at the ramp foot at
  either end of the bridge, which today's `END_RAMP` at a `lifted` station marks.
  Density is not used on the span: it is low over water, and `DENSITY_BRIDGE` (30m) is
  far shorter than a bridge.
- **The class takes one.** `takesPavement`'s class rule (not highway, path or pier). A
  motorway bridge gets none.

Before building, confirm in the live build that both cases exist: a bridge with
path-family partner decks beside it, and one without. Use the debug overlay on two
Stockholm bridges. If mapped partners turn out to be rare, the first criterion still
holds; it just seldom fires.

### Placement: inside the deck, not by widening it

The sidewalk is laid inside `road.width`, from the deck edge inward by `DECK_SIDEWALK`
(about 1.6m). Widening the deck instead would change:

- the shader's lane count, `floor(width / 3.75)`;
- the colliders, piers and railings, and the junction geometry at both ends.

Inside the width, the railing (0.3m in from the edge) stands on the back of the sidewalk,
as a real parapet does.

The cost is a narrower carriageway: about 4.8m on an 8m street bridge, 5.6m on a primary.
The centre line stays centred. The edge of lane paint on a major bridge may be hidden
under the sidewalk, which is acceptable for a first pass. This is open question A.

### One run from street to span

The ground pavement and the deck sidewalk are one run per side, so there is no seam at
the ramp foot:

- **Stations.** Planning continues through `lifted` stations instead of dropping them. A
  station whose lift exceeds `ROAD_DECK_LIFT` is a deck station. Its opening is not probed
  outward (nothing is beside a deck): `inner = -DECK_SIDEWALK`, `outer = 0`.
- **Transition.** Over `DECK_TAPER` (about 10m) before the first deck station:
  - `inner` moves from `-KERB_TUCK` in to `-DECK_SIDEWALK`;
  - `outer` comes in from the ground opening to 0;
  - the kerb runs diagonally onto the carriageway.

  Smoothed in `smoothOpenings` as a fourth case.
- **Heights on the deck** come from the road's elevation profile (`sampleRoadElevation` at
  the station's along and across, with the deck's tilt), through a new surface method:
  - `deckSurfaceAt(road, along, across)` gives `kerbBase`;
  - `top` is `kerbBase + KERB_HEIGHT`;
  - `outerTop` is `top` plus a 2% cross-fall toward the kerb;
  - no `groundAt` and no `MAX_FALL` clamp.

  Where the profile is at grade, `deckSurfaceAt` and `roadSurfaceAt` must agree. Test
  that, or the switch is a step.
- **End ramps.** A run that carries on onto a deck does not take its `END_RAMP` at the
  ramp foot. The drop is only where the run actually ends.
- **Junctions on a deck** (a slip road joining on the span) end the run with `END_RAMP`,
  as junction corners do on the ground. Not in scope to wrap.

### Mesh, footing and furniture

- **Mesh.** `PavementRun` gets a `deck` flag. Deck runs build into a second geometry that
  is not passed through `drapeOnLatticeJob`, with the same material. A transition run is
  split at its first deck station, and the two share that station so the geometry is
  continuous. Shadows as on the ground (cast off, receive on).
- **Walking.** Walking works through `topAt` with item 1's ceiling. The bridge colliders
  are unchanged, because the sidewalk is inside the deck.
- **Railings.** Raise the railing's base by `KERB_HEIGHT` where a deck sidewalk is under
  it, so the top rail stays about 1.1m over the paving. Pass a per-side flag into
  `buildRoadRailingGeometry`.
- **Street lights.** `streetLights.ts:344` places bridge lamps from the road edge. Check
  that they land on the sidewalk, inside the railing, not on the carriageway side of the
  new kerb.

### Paths on bridges ("have pathways on them")

- **A mapped footway deck beside the carriageway** is the sidewalk. Nothing is added on
  that side.
  - Where the ground pavement meets that footway at the ramp foot, the footway is
    `ALONGSIDE` and is taken in, up to where 2d's height check stops it (where it lifts).
  - Then the pavement's end flares into the footway deck with 2a's throat instead of an
    `END_RAMP`, so the walker steps from paving onto the footway deck with no drop.
- **A path ending at a deck sidewalk** (stairs down to a quay, a footway at the abutment),
  whose end height is within 0.3m of the sidewalk's top at that point, gets 2a's throat.
  This is the deck version of `linkPathEndsJob`. It has to compare heights, which the
  at-grade `pathLinks` does not.
- **Footbridges** (path-only bridges) are already path decks. Paved ones pick up 2c's slab
  pattern and nothing else.

### Tests

- **Planner** (`pavements.test.ts`, fake surface with a `deckSurfaceAt` and a lifted
  middle):
  - one continuous run per side;
  - `inner` reaches `-DECK_SIDEWALK` within `DECK_TAPER`;
  - no `END_RAMP` drop at the ramp foot;
  - heights follow the deck, not `groundAt`;
  - no deck sidewalk where a parallel path deck is given.
- **Index:** a deck run over a ground run answers both under the right ceilings.
- **e2e:** extend the bridge spec, if there is one; otherwise a new one that walks the
  person onto a bridge sidewalk and reads `doorstepSurfaceAt` against the deck height.

## 4. Expand the pavement where it visibly fails today

Each item is tied to something you can see in the game now. Nothing here is "more for
its own sake".

- **4a. Driveways break the pavement.**
  - Every service road (driveway, car park entrance) ends the pavement either side with an
    `END_RAMP`, so a residential street's pavement is cut into pieces a house long.
  - A Stockholm pavement runs on across a driveway with a lowered kerb (gångbaneöverfart).
  - **Approach:**
    - Split `blocked` so a service-kind carriageway answers a new `DRIVEWAY` hit, which is
      passable.
    - A station on one gets `drop` toward a `DRIVEWAY_KERB` of about 3cm (no tactile),
      ramped over `DROP_RAMP` like a path crossing.
    - The paving's top over it is held over the service road's surface plus `PATH_CLEAR`,
      by the same over-not-under rule a crossing path uses (generalise `pathTop` to
      `crossTop`).
  - **Not a driveway:**
    - a service road that meets the street almost along it (`ALONG_PATH`'s cosine);
    - one wider than 6m at the crossing, which is a yard entrance and a road.
  - **Tests:**
    - a run continues across a 4.5m service road with the drop and no tactile;
    - it still ends at a minor street;
    - it ends at a service road running along the kerb.
- **4b. A lawn corner at every city block.**
  - At a junction both runs step out round the rounded corner and end, leaving the
    quadrant between their back edges and the corner building as grass.
  - **Approach:**
    - After all runs are planned, find pairs of run ends on adjacent sides of the same
      junction corner: ends within about 12m, on the corner's two streets.
    - Lay a corner apron, a fan from the corner arc's midpoint across both back edges.
    - Use it only where every probe inside the fan is `CLEAR`, `WALL` or a path, and where
      at least one end is on a `wall` (a built corner). A suburban corner with gardens
      stays green.
    - Heights interpolate the two end stations. Built into the same mesh and index as an
      extra quad run.
  - **Tests:**
    - two runs ending at a corner with a building fill it;
    - with no building, it does not fill;
    - with a road in the quadrant, it does not fill.
- **4c. One width for every street.**
  - `PAVEMENT_WIDTH` is 2.4m on a cul-de-sac and on a primary through Södermalm.
  - **Approach:** `pavementWidthFor(road)`: major 3.2m, minor 2.4m, living_street and
    pedestrian-adjacent 2.0m. `nominal`, `ABSORB_NEAR` and `WALL_REACH` stay measured
    as they are.
  - Probes grow by about a third on major roads only. Check the build-time counters
    before and after.
- **4d. Every pavement is the same slab.**
  - A per-run tint and slab variant, chosen by a hash of the road id: concrete slabs, or
    asphalt footway in the suburbs below a density.
  - Plus a grime gradient darkening the paving near the kerb and the back edge.
  - In `withPavingPattern` only: one attribute the shader already has room for (check the
    count first) or derived from the existing channels. No per-run material.
  - Last, and optional.

## Cross-cutting

- **Build slicing.** The new probes (2a, 4a, 4b) count toward `PROBES_PER_YIELD` like the
  existing ones. The deck planning in item 3 reads profiles, which is cheap, but stays
  inside the same generator. 4b runs after all runs and is sliced by run-end pairs.
- **Rebuild cost.** Nothing new is allocated per building per visibility check. All of
  this is per build.
- **Units.** Every new constant is in metres in local space. `across` in
  `sampleRoadElevation` is signed from the centreline, while station offsets are measured
  from the kerb line. Convert in one helper and test it.
- **Comments** follow the house style: each constant says what failure it prevents.
- **Verification per item:**
  - `pnpm check`;
  - then the Playwright specs that touch the world:
    - `world-generation`
    - `bus-interior-walk`
    - `start-screen`
    - any bridge spec
  - then `pnpm test:all` before calling the whole plan done;
  - a session log per item in `docs/logs/`, with `docs/PROGRESS.md` and `docs/TODO.md`
    updated.
- **Visual check.** Headless frames with Hills at Real:
  - a pavement with a footway leaving it, for 2;
  - a bridge with and one without a mapped footway deck, for 3;
  - a residential street with driveways, for 4a;
  - a city block corner, for 4b.

## Open questions (with the default to build if unanswered)

- **A. Bridge sidewalk: inside the deck, or widen the deck?**
  - Default: inside, 1.6m. The carriageway narrows, but lanes, colliders, piers and
    junctions are left alone.
  - Widening is the better picture on narrow street bridges, and roughly triples the work.
    It is the follow-up if 4.8m of carriageway reads too tight.
- **B. "If needed" for bridges.**
  - Default: the three-part test in item 3. The bridge's class takes pavements, its
    approach has a pavement on that side, and no mapped footway deck runs beside it.
- **C. Driveways (4a).**
  - Default: every service road crossed at more than 35 degrees and narrower than 6m.
  - If the tiles' `service` subclass (driveway, parking_aisle, alley) can be carried onto
    `WorldRoad`, alleys should probably keep ending the pavement. Check
    `maplibreProvider.ts`'s `absorbFeature` first.
