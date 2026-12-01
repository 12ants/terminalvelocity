# Drivable road tunnels

Status: approved 2026-11-17, with the three open questions settled as proposed (passages stay
out, the bus keeps its tunnel penalty, the drive-through spec is `@lean`). The first of two projects; the second, rails, gets a
design of its own once this one is built (see "What this leaves for rails").

## Intent

The player can drive through Stockholm's road tunnels: down the cutting to the tunnel mouth,
through a lit tube under the hill or the street, and out at the far end, in any vehicle,
with the camera staying inside with them. Today none of that is possible. Tunnel roads are in
`WorldData` and have elevation profiles, but `surfaceVisibility` never draws them, because
the ground is one solid surface with no hole and no mouth. The physics ground is
`max(terrain, road)`, so a car that reaches a tunnel is pushed back up onto the ground above
it.

Rails come next. Trains come later still, and are out of scope for both.

## Goals

- Every road tunnel in range (below) is drawn and drivable end to end: an open cutting where
  the road is below the ground, a covered tube where it runs under something, and a portal
  between the two.
- This works the same with Hills at Flat (the default) and at Real.
- Inside, it reads as a tunnel: no sunlight, the tunnel's own lights day and night, and walls
  that the car hits and that keep the chase camera inside.
- Above a tube, nothing changes. The hill, the park and the street over a tunnel stay where
  they are, and a walker or a car up there stays on the surface.

## Non-goals

- **Foot and cycle underpasses.** Path-family tunnels (about 600 ways) stay hidden, as now.
  The user chose road tunnels only.
- **Building passages and garage ramps** (see "Which tunnels"). They stay hidden, as now.
- **Rails, rail tunnels, trains.** The next project.
- **Underpasses with no tunnel tag** (`ground` at a negative `layer`). `surfaceVisibility`
  keeps hiding them.
- **Tunnel names, signs or traffic.**

## Anti-goals

These would make it a failure even if a car can get through:

- A trench where the map has a tunnel: a long tunnel under a park drawn as an open cut.
- A hole in the ground with nothing in it: sea level, sky or the backs of faces showing
  through a cutting or a portal.
- A car or walker on the surface falling into a tube, or one in a tube popped up onto the
  hill.
- Daylight on the road a hundred metres into a tunnel.
- A measurable per-frame cost anywhere no tunnel is in view, or a build slice that drops a
  frame.

## Constraints

- **Build work stays sliced.** Everything below runs inside `threeWorld`'s build generator
  and yields like the rest (`buildScheduler`).
- **One answer to "what is the ground here"** stays `terrainHeightAtXZIndexed` for the
  terrain. The tunnel changes the physics ground composition in one place: the
  `setGroundHeight` callback in `nackaRuntime.tsx`, which today returns
  `max(terrain, roadHeight)`.
- **Spatial indexes key cells by a flat integer and range-check first** (`spatialGrid.ts`).
  The physics asks the tunnel index per tick.
- **`world/` builds, `game/` plays.** The cutting and tube geometry, their colliders and the
  footprint index live in `src/world/roads/`; the runtime only reads them.
- **The flat world takes its old path** apart from the tunnels themselves. Its
  `pnpm perf:build` fingerprint will change, and the change is recorded with the
  build-time delta.

## Which tunnels

A road way is in scope when all of these hold:

- `structure === 'tunnel'`, and its kind is not in the path family (`getRoadFamily`). Path
  tunnels stay hidden.
- It is not a **building passage or garage ramp**. OpenMapTiles folds OSM's
  `tunnel=building_passage` and ramps into car parks under buildings into the same
  `brunnel=tunnel` as a real tunnel. Measured on the shipped tiles, 86 of 125 `service`
  tunnel pieces and 50 of 69 `minor` lie mostly under a building footprint, with a median
  length of 18 to 24 m. These are archways into courtyards and ramps into garages. Dug six
  metres down, every courtyard archway in Södermalm would become a cutting in front of a
  wall. Rule: a tunnel way whose length is mostly under building footprints, and which is
  shorter than a threshold, is a passage. The builder sets the threshold by measuring the
  cached map. Motorway and trunk ways are never passages: some run under buildings for real,
  where housing is built over the road.

About 270 tile pieces remain, most of them motorway (Södra länken, Norra länken,
Söderledstunneln and their ramps), plus trunk, secondary, tertiary and some
`service`/`minor` tunnels under hills and streets.

## Approaches considered

How the ground opens where a road drops below it:

- **A. Cut holes in the ground layers at build time.** Chosen. Each layer lying on the ground
  has the cuttings removed as it is built. That covers the elevation ground mesh, the flat
  plane, the flat world's water fallback plane at -0.45 m (which would otherwise flood every
  cutting), landuse/park polygons, water polygons and pavements, all through `polygonOps.ts`.
  It costs nothing per frame. The price is changing each ground-layer builder once.
- **B. Discard ground pixels inside a cutting in the shader.** Fewer builders change, but
  it costs something on every ground pixel, every frame, under software WebGL where the
  hilly world already runs at two-thirds speed. Edges are only as sharp as the mask, and
  every ground material needs the include.
- **C. Lower the ground's own heights into the cutting.** Ruled out. The hill grid is 8 m
  and the flat plane's cells are 62 m, too coarse for a 10 m cutting with vertical walls.

## Design

### 1. How deep a tunnel lies (`roadElevationProfile.ts`)

Today a tunnel is dug only where it crosses another road, to 4.9 m
(`CROSSING_VERTICAL_CLEARANCE`) under it, and nowhere else. A tunnel under a park stays at
grade on the flat world. Over real ground, approach roads are never dug (`dugAllowed`).

New rule: every in-scope tunnel way lies at least `TUNNEL_DEPTH` under the ground above it
along its whole length. `TUNNEL_DEPTH` is about 6 m: about 5 m of headroom (the 4.5 m
crossing clearance, plus room for the lights), the roof, and a margin so the roof never shows
through the landuse relief. This is a cap on the tunnel, like the existing crossing cap, so
`minTwoPass` carries the dig out through the portals into the approach roads at the 6% grade
(about 100 m of cutting for a full-depth portal). `propagateRampsAcrossJunctions` hands it on
across junctions as today.

Over real ground, approach roads may now be dug, but only where the dig comes from a
tunnel's cap. A crossing clearance still never digs a street there. The restriction
existed because a street dug under the DEM's own cut was "buried five metres under the
hillside". With the ground cut open, a dug approach is a visible, drivable cutting instead.
**Risk to measure:** at a real portal the DEM is smoothed (8 m grid from 4.9 m pixels), so the
ground directly over the mouth may stand only a few metres above the road. The cap then digs
the approach deeper than the real road by the difference. The builder measures this at the
known portals and, if it reads wrong, relaxes the cap within a ramp length of a portal so
the cutting runs into the tagged way instead, rather than digging the approach deeper. "The
ground above" under water is the carved bed, not the water surface.

### 2. Cuttings, tubes and portals (a new module, e.g. `roads/tunnels.ts`)

A pure function, built after the profiles, that turns the profiled roads into tunnel pieces:

- **Tube:** the stretch of an in-scope tunnel way with at least `TUNNEL_DEPTH` of ground over
  it. On the flat world that is the whole tagged way. Over real ground, the stretch with
  enough cover.
- **Cutting:** any stretch of a profiled road, tunnel or approach, that is below the ground
  by more than a few centimetres but has less cover than a tube needs. Its footprint is the
  road's width plus a shoulder and the wall thickness.
- **Covered where something stands over it.** Where an at-grade road or a building footprint
  crosses a cutting, that stretch is roofed and counted as tube. That is cut-and-cover, so
  nothing at grade is ever left hanging over a hole. This uses the crossings the profile
  builder already finds, plus building footprints.
- **Portal:** where a tube meets a cutting. **End wall:** a tube end that meets nothing (a
  dead end underground).
- Tube ends that meet another tube are open. Where one tunnel way joins another underground
  (Södra länken's interchanges), the side walls open where the other's carriageway passes at
  the same height, as bridge parapets already do (`bridgeRailings.ts`).

The output is plain data: footprint polygons for cuttings and tubes, wall polylines with
their heights along them, portal and end-wall quads, and light positions. It is unit-testable
without WebGL, as the bridge modules are.

### 3. Opening the ground (approach A)

The cutting footprints, never the tube footprints, are subtracted from every layer laid on
the ground:

- the elevation ground mesh (`terrain/groundMesh.ts`), clipped in the pieces that touch a
  cutting's bounds only;
- the flat plane (`tonedGroundPlaneGeometry`) and the water fallback plane;
- landuse, park and water polygons before they are draped or extruded;
- the road surface's pavements, plus anything placed on the ground in a cutting (trees,
  lamps, signs, post boxes, shelters), which is skipped there.

The ground over a tube stays exactly as it is.

### 4. Drawing the tunnel

- **The road.** In-scope tunnel ways become visible: `surfaceVisibility` returns `visible`
  for them, and their ribbons draw as bridges' do (`surfaceWays.ts` already sends tunnels to
  ribbons). Path tunnels, passages and negative-layer underpasses stay hidden. Lane markings
  are drawn in tubes (`roadMarkings.ts` skips tunnels today).
- **The tube.** Walls and a ceiling along the road's profile, about 1 m outside each kerb,
  with lights in a line every 10 to 15 m (instanced, emissive only, no real light sources).
  Walls are a light, tiled or painted concrete; the ceiling is dark.
- **No sun inside.** The tube's surfaces, and the road ribbon under a tube, take no direct
  sun, so the far end of a long tunnel is not sunlit outside the shadow map's reach. The
  tube casts shadows, so a car inside, which is always within the shadow map, is shaded.
  The builder decides how (a material variant, or relying on shadows plus the variant).
- **Cuttings.** Retaining walls on both sides, from the road up to the ground surface along
  the wall's line (on hills, the wall top follows the terrain). A low parapet or railing
  along the top edges uses the bridge railing look.
- **Portals.** A concrete headwall from the tube's roof up to the ground and out to the
  cutting's walls, around the opening. An end wall closes a dead end.
- Everything carries the tunnel road's inspection record.

### 5. Physics and camera

- **Tunnel footprint index** (`spatialGrid.ts` style, flat integer keys, range-checked):
  "is this point in a cutting, in a tube, or neither".
- **Ground composition** (the `setGroundHeight` callback):
  - In a cutting, the terrain is gone, so the answer is the road surface.
  - In a tube, the answer is the terrain when `maxHeight` reaches the terrain, and the road
    below when it does not. A car up on the hill gets the hill; a car in the tube gets the
    road. The existing `maxHeight` parameter carries this. Queries with no `maxHeight`, such
    as spawn placement, still get the top surface.
- **Walls and ceiling as colliders.** These are descriptors like `BridgeCollider`, streamed
  by the same near-focus layer (`physics/bridgeLayer.ts`, generalised or reused), in a
  category the chase camera's boom casts against (`castBuildings` today casts
  `CATEGORY_BUILDINGS`). The ceiling stops the boom; the walls stop the car and the walker.
  Cutting walls are colliders too.
- **Water.** A body in a tube under a lake must not count as being in the water.
  `waterSurfaceAt` is XZ only today; the swim and sink checks consult the tube index.

### 6. The bus

The router's `HIDDEN_ROAD_COST` (6x) applies to roads whose surface is not drawn, read
through `isSurfaceVisible`. Making tunnels visible would drop it and send the opening ride
through Södra länken. The penalty stays on tunnels explicitly, so every bus route,
including the opening ride, is unchanged. Whether the bus should take tunnels is a later
decision.

## Testing

- **Unit tests (Vitest)**, pure, no WebGL:
  - the depth rule: a tagged tunnel under a park on the flat world lies at least
    `TUNNEL_DEPTH` down along its length, and its approaches ramp at 6% or less;
  - passage detection on fixture buildings;
  - tunnel pieces: tube, cutting, portal and end wall from fixture profiles; covered where
    an at-grade road or a building crosses; walls open at an underground junction;
  - ground clipping of the plane, the ground-mesh pieces and polygons;
  - ground composition: in a tube below the terrain gives the road, above it gives the
    terrain, and in a cutting gives the road;
  - the bus cost on tunnels is unchanged.
- **Playwright:** one spec that puts the car at a tunnel approach on the shipped tile cache,
  drives it through, and asserts that it stays under the hill and comes out at the far
  portal. Tagged `@lean`, so the done gate covers it.
- **Measured and recorded in the session log:** `pnpm perf:build` before and after (time and
  fingerprint), the number of tunnels, cuttings and passages on the cached map, and the
  approach depth at the known portals over real ground.

## What this leaves for rails

The rails project draws rail lines as a network of their own, separate from roads, so trains
can run on it later. Its tunnel mouths reuse this project's cuttings, portals and ground
clipping, so the tunnel-piece builder takes a "way with a profile and a width", not a
`WorldRoad` specifically.

## Left to the builder

- Exact `TUNNEL_DEPTH`, shoulder, wall thickness and light spacing.
- The passage length threshold, from measurement.
- How the tube's surfaces avoid sunlight.
- Ceiling handling at underground junctions, where two tubes' ceilings overlap at the same
  height and would z-fight.
- Whether the bridge collider layer is generalised or a second layer is made.
- How many triangles the ground clip adds, and keeping it in slices.

## Follow-ups for `docs/todo/`

- Building passages: archways through the facade and collider, so a car drives into the
  courtyard.
- Foot and cycle underpasses.
- Whether the bus routes through tunnels (and what that does to the opening ride).
- Rails (next project), trains (later).
