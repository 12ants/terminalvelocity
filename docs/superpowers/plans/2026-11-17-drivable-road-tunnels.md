# Drivable Road Tunnels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Road tunnels are drawn and drivable end to end: an open cutting where a road dives
under the ground, a lit tube where it runs covered, and a portal between them, on both the
flat and the hilly world.

**Architecture:** The road profile builder digs every drivable tunnel `TUNNEL_DEPTH` under
the ground and carries the dig out into its approaches. A pure planner turns those profiles
into runs (tube or cutting), footprints, walls, ceilings, portals and lights. The cutting
footprints are subtracted from every ground layer as it is built. The tube is drawn from the
plan with sunless materials. Its walls and ceiling become `BridgeCollider`s on the existing
bridge physics layer, and the runtime's ground callback consults the tunnel footprints, so a
body under the terrain stands on the road.

**Tech Stack:** TypeScript, Three.js, clipper-lib (through `src/world/roads/polygonOps.ts`
only), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-17-drivable-road-tunnels-design.md`

## Global Constraints

- pnpm only, every shell command prefixed with `rtk`.
- `@/...` imports across folders, `./x` within one. `src/world/` never imports `src/game/`.
- Build work is sliced: anything per road, per triangle or per polygon inside `threeWorld`'s
  build runs in a generator that yields well inside a 4 ms slice (`WORLD_BUILD_BUDGET_MS`).
- Spatial lookups go through `createSpatialGrid` (`src/world/spatialGrid.ts`): flat integer
  keys, range-checked.
- Comments say why (the failure a constant or guard prevents), never what.
- Values from the spec: `TUNNEL_DEPTH = 6` m, about 5 m headroom
  (`TUNNEL_HEADROOM = 5`), ramps at the existing 6% (`ROAD_ELEVATION_MAX_SLOPE`), walls
  about 1 m outside each kerb (`TUNNEL_SHOULDER = 1`), lights every 10 to 15 m
  (`TUNNEL_LIGHT_SPACING = 12`).
- In scope: `structure === 'tunnel'`, not path family, not a building passage. Motorway and
  trunk are never passages.
- The bus is unchanged: `HIDDEN_ROAD_COST` still applies to every tunnel.
- Done means `rtk pnpm check` and `rtk pnpm test:lean` pass, with counts reported. Never run
  `pnpm test:e2e` or `pnpm test:all` without asking the user.

## Review Focus

- **A tunnel split at a tile seam** (two tunnel ways meeting end to end): no portal, end
  wall or wall across the road at the seam. Test in Task 3.
- **An approach shorter than the ramp**, which runs into a junction: the dig carries into the
  side street, which must come back marked `approach` and get a cutting with walls. Tests in
  Tasks 2 and 3.
- **Anything placed with no `maxHeight`** (spawn, teleport, a vehicle put down) over a tube
  lands on top of the hill, not in the tube. Test in Task 5.
- **The chase camera in a tube** must be stopped by the ceiling: the ceiling colliders must
  cover the tube's footprint and sit in `CATEGORY_BUILDINGS`, which the boom casts. Test in
  Task 5.
- **A world with no tunnels** is built exactly as before: no clipping pass touches its
  geometry. Tests in Tasks 4 and 7.

---

### Task 1: Which tunnels are drivable

**Files:**
- Create: `src/world/roads/tunnelScope.ts`
- Modify: `src/world/roads/surfaceVisibility.ts`
- Test: `tests/world/roads/tunnelScope.test.ts`, `tests/world/roads/surfaceVisibility.test.ts`,
  `tests/game/vehicles/busRouting.test.ts`

**Interfaces:**
- Produces:
  - `PASSAGE_MAX_LENGTH = 60`, `PASSAGE_BUILDING_FRACTION = 0.5`
  - `isBuildingPassage(road: WorldRoad, insideBuilding: (x: number, z: number) => boolean): boolean`
  - `drivableTunnelIds(roads: readonly WorldRoad[], insideBuilding: (x: number, z: number) => boolean): Set<string>`
  - `isSurfaceVisible(road: Pick<WorldRoad, 'id' | 'structure' | 'layer'>, options?: { debugShowHiddenRoads?: boolean; drivableTunnels?: ReadonlySet<string> }): boolean`

- [ ] **Step 0: Record the baseline.** On the unchanged branch run `rtk pnpm perf:build` and
  save its output (build time, slices, fingerprint) to the scratchpad for Task 9.

- [ ] **Step 1: Write the failing tests** in `tests/world/roads/tunnelScope.test.ts`:
  - `treats a short service tunnel mostly under a building as a passage`: a `service` way
    of 20 m, with `insideBuilding` true over 15 m of it, gives `isBuildingPassage(...) === true`.
  - `never treats a motorway or trunk under a building as a passage`: the same geometry as
    `motorway` and as `trunk` gives `false`.
  - `does not treat a long tunnel under a building as a passage`: a `minor` way of 120 m,
    fully inside, gives `false`.
  - `selects road tunnels and leaves path tunnels, passages and ground roads out`:
    `drivableTunnelIds` over a `primary` tunnel (in), a `footway` tunnel (out), a passage
    (out) and a `primary` ground road (out) equals `new Set(['primary-tunnel'])`.

  In `surfaceVisibility.test.ts`:
  - `draws a drivable tunnel only when it is in the set`: a tunnel road with id `t` is hidden
    with no options, and visible with `{ drivableTunnels: new Set(['t']) }`.

  In `busRouting.test.ts`:
  - `still weighs a drivable tunnel as hidden`: a graph over a tunnel link gives that link
    weight `HIDDEN_ROAD_COST` times its length. This pins that `buildRoadGraph` keeps calling
    `isSurfaceVisible(road)` without the drivable set.

- [ ] **Step 2: Run them to see them fail.**
  `rtk pnpm vitest run tests/world/roads/tunnelScope.test.ts tests/world/roads/surfaceVisibility.test.ts tests/game/vehicles/busRouting.test.ts`.
  Expected: the module is not found, and the visibility test fails. The bus test passes
  already; it is a pin.

- [ ] **Step 3: Implement.**
  - `isBuildingPassage`: false for motorway and trunk, and false when longer than
    `PASSAGE_MAX_LENGTH`. Otherwise, the fraction of length under a building, sampled at
    most every 2 m along each segment, is at least `PASSAGE_BUILDING_FRACTION`.
  - `drivableTunnelIds`: structure `tunnel`, `getRoadFamily(kind) !== 'path'`, and not a
    passage.
  - `isSurfaceVisible`: returns true for a road whose id is in `drivableTunnels`.
    `surfaceVisibility()` stays as it is. Update the module doc for the new branch.

- [ ] **Step 4: Run the tests to see them pass**, using the same command as Step 2.

- [ ] **Step 5: Commit.**
  `rtk git add -A && rtk git commit -m "Tell drivable tunnels from passages and path tunnels"`

---

### Task 2: Dig drivable tunnels to full depth

**Files:**
- Modify: `src/world/roads/roadElevationProfile.ts`
- Test: `tests/world/roads/roadElevationProfile.test.ts`

**Interfaces:**
- Consumes: `drivableTunnelIds` (Task 1), only through the caller's predicate.
- Produces:
  - `export const TUNNEL_DEPTH = 6`
  - a new option on `buildRoadElevationProfilesJob` and `buildRoadElevationProfiles`:
    `drivableTunnel?: (road: WorldRoad) => boolean`
  - a new field `RoadElevationProfile.tunnel?: 'tube' | 'approach'`. It is `'tube'` on a
    drivable tunnel, and `'approach'` on any road dug by a cap that was carried out from one.

- [ ] **Step 1: Write the failing tests** in a new `describe('drivable tunnels')`, using the
  fixture `south` (0,-150 to 0,0), `tube` (`structure: 'tunnel'`, 0,0 to 0,100 to 0,200)
  and `north` (0,200 to 0,350). All are `primary`, width 8, on flat ground with no
  terrain, and built with `{ drivableTunnel: (road) => road.id === 'tube' }`:
  - `digs a drivable tunnel TUNNEL_DEPTH under flat ground along its whole length`: every
    sample of `tube` has `height <= -TUNNEL_DEPTH + 1e-6`.
  - `ramps its approaches back to grade at no more than the road grade`: on `south` and
    `north`, each consecutive pair of samples has `|dh| / dDistance <= 0.06 + 1e-3`. The far
    end of each is at `ROAD_BASE_ELEVATION` within 1e-3.
  - `marks the tube and the roads its dig reaches`: `tube.tunnel === 'tube'`, and
    `south.tunnel` and `north.tunnel` are both `'approach'`.
  - `carries the dig into a side street at a junction inside the ramp`: add `side` from
    (0,-40) to (60,-40), splitting `south` at (0,-40). Then `side.tunnel === 'approach'` and
    the first sample of `side` is below -2.
  - `digs under the ground there, not under the sea`: put a 10 m-high wood polygon over
    z = 50 to 150 (`terrain` from `computeTerrainClearance`). The `tube` sample at z = 100 is
    at most the wood's relief minus `TUNNEL_DEPTH`.
  - `leaves a tunnel that is not drivable as it was`: the same roads with no option give
    `profiles.has('tube') === false`.
  - `digs the approach over real ground only from a drivable tunnel`: use a constant 20 m
    `ElevationSampler`, built with the `samplerOf` helper copied from `roadDatum.test.ts`,
    and pass `terrainIndex: buildTerrainIndex([], undefined, sampler)`. With the option,
    `south` dips below its grade near z = 0. Without it, and with a crossing road over
    `tube` at z = 100, `south` never goes below its grade.

- [ ] **Step 2: Run them to see them fail:**
  `rtk pnpm vitest run tests/world/roads/roadElevationProfile.test.ts -t "drivable tunnels"`.

- [ ] **Step 3: Implement.**
  - After the bridge loop, for each road where `drivableTunnel(road)` holds: call
    `ensure(road.id)`. At each vertex, set
    `cap[i] = min(cap[i], terrainReliefAtIndexed(point, terrainIndex) + (elevation ? elevation.heightAt(x, z) - datum[i] : 0) - TUNNEL_DEPTH)`.
    Add the road to `offGround` and to a new `deep: Set<string>`.
  - Pass `deep` into `propagateRampsAcrossJunctions`. Where it lowers a neighbour's cap from
    a road in `deep`, add the neighbour to `deep`.
  - In the emit loop:
    `dugAllowed = !terrainIndex.elevation || info.structure === 'tunnel' || deep.has(roadId)`.
    Set `tunnel` to `'tube'` for drivable ways and to `'approach'` for the rest of `deep`.
  - Update the comment above `dugAllowed`. A street dug under the DEM's cut used to be buried
    out of sight. Now the ground over it is cut open, so it is a cutting, and only a
    drivable tunnel's dig may do it.

- [ ] **Step 4: Run the whole file**
  (`rtk pnpm vitest run tests/world/roads/roadElevationProfile.test.ts tests/world/roads/roadDatum.test.ts`).
  Expected: PASS, with every existing test unchanged.

- [ ] **Step 5: Commit.**
  `rtk git commit -am "Dig drivable tunnels their full depth and carry the dig out to their portals"`

---

### Task 3: The tunnel planner

**Files:**
- Create: `src/world/roads/tunnelPlan.ts`
- Test: `tests/world/roads/tunnelPlan.test.ts`

**Interfaces:**
- Consumes: `RoadElevationProfile.tunnel` and `TUNNEL_DEPTH` (Task 2); `bufferPolylines`,
  `unionPaths` and `ClipPaths` from `polygonOps.ts`; `sampleRoadElevation`.
- Produces:
  ```ts
  export const TUNNEL_HEADROOM = 5;
  export const TUNNEL_ROOF = 0.5;
  export const TUNNEL_SHOULDER = 1;
  export const TUNNEL_WALL_THICKNESS = 0.4;
  export const CUTTING_MIN_DEPTH = 0.15;
  export const TUNNEL_LIGHT_SPACING = 12;
  export interface TunnelWayInput { id: string; width: number; profile: RoadElevationProfile }
  export interface TunnelPlanContext {
    /** Top of the ground in world heights: real ground plus landuse relief. */
    groundAt(x: number, z: number): number;
    /** A building or an at-grade carriageway stands over this point. */
    coveredAt(x: number, z: number): boolean;
  }
  export type TunnelRunKind = 'tube' | 'cutting';
  export interface TunnelRun { roadId: string; kind: TunnelRunKind; from: number; to: number }
  export interface TunnelWallLine { roadId: string; kind: TunnelRunKind; side: -1 | 1; points: LocalPoint[]; floor: number[]; top: number[] }
  export interface TunnelCeiling { roadId: string; points: LocalPoint[]; heights: number[]; halfWidth: number }
  export interface TunnelEnd { roadId: string; kind: 'portal' | 'end-wall'; centre: LocalPoint; across: LocalPoint; halfWidth: number; floor: number; ceiling: number; top: number }
  export interface TunnelPlan { runs: TunnelRun[]; cuttings: ClipPaths; tubes: ClipPaths; walls: TunnelWallLine[]; ceilings: TunnelCeiling[]; ends: TunnelEnd[]; lights: Array<{ x: number; y: number; z: number }> }
  export function* planTunnelsJob(ways: readonly TunnelWayInput[], context: TunnelPlanContext): Generator<void, TunnelPlan, void>;
  export function planTunnels(ways: readonly TunnelWayInput[], context: TunnelPlanContext): TunnelPlan;
  ```

- [ ] **Step 1: Write the failing tests.** Build the Task 2 fixture's profiles with
  `buildRoadElevationProfiles` and plan them with `groundAt = () => 0` and
  `coveredAt = () => false`:
  - `makes the tagged way a tube and its approaches cuttings`: the runs are exactly one
    `tube` on `tube` over its whole length, plus a `cutting` on each of `south` and `north`
    ending where the depth falls below `CUTTING_MIN_DEPTH`.
  - `puts a portal at each end of the tube and no end wall`: there are 2 ends, both
    `portal`. Each has `ceiling - floor` within 1e-3 of `TUNNEL_HEADROOM` and `top` equal to
    `groundAt` there.
  - `closes a dead end`: delete `north`, and the tube's far end is an `end-wall`.
  - `does not end the tube at a seam`: split `tube` at z = 100 into two tunnel ways. There
    is still one end per portal, no `end-wall`, and the walls are continuous: the end of one
    wall line is within 0.01 m of the start of the next on each side.
  - `roofs a cutting where a street crosses it`: with `coveredAt` true for z in [-30, -20],
    that stretch of `south` is a `tube` run, with a portal on each side of it.
  - `opens the walls where another tunnel joins underground`: a second drivable tunnel way
    joins `tube` at (0,100) from (80,100). No wall point of either way lies within the
    other's carriageway strip.
  - `spaces lights along the tube`: the light count is `floor(200 / TUNNEL_LIGHT_SPACING)`
    ±1, each light has `y` within 0.3 of the road plus `TUNNEL_HEADROOM`, and there are no
    lights in a cutting.
  - `gives the cutting footprint the road, shoulder and wall`: the cutting paths cover
    (`width / 2 + TUNNEL_SHOULDER`, z = -20) and do not cover (`width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS + 0.5`, z = -20).
    Test with `pointInPolygons(toPolygons(plan.cuttings), x, z)`.
  - `returns an empty plan for no ways`: every array is empty.

- [ ] **Step 2: Run them to see them fail:** `rtk pnpm vitest run tests/world/roads/tunnelPlan.test.ts`.

- [ ] **Step 3: Implement.** Classify each profile sample by `depth = groundAt - height`.
  - A `tube` way's sample is `'tube'` when `depth >= TUNNEL_HEADROOM + TUNNEL_ROOF` or it is
    covered.
  - Any way's sample is `'cutting'` when `depth > CUTTING_MIN_DEPTH`.
  - Otherwise the sample is at grade.
  - An `approach` way's covered sample deeper than `CUTTING_MIN_DEPTH` is `'tube'`.

  Runs are maximal stretches of one kind. Footprints are `bufferPolylines` of each run at
  `width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS`, joined per kind. Wall lines are
  offset `width / 2 + TUNNEL_SHOULDER` each side, with `floor` from `sampleRoadElevation`
  at that side. `top` is `floor + TUNNEL_HEADROOM` in a tube and `groundAt` in a cutting.
  Drop wall points inside another way's strip whose height there is within 0.5 m.

  To decide ends, join ways at their end points (0.75 m snap, as `JUNCTION_SNAP_METERS`):
  - tube against cutting is a portal;
  - tube against tube is open;
  - tube against nothing is an end wall.

  Ceilings follow the tube runs at `floor + TUNNEL_HEADROOM`. Yield every few ways.

- [ ] **Step 4: Run the tests to see them pass.**

- [ ] **Step 5: Commit.** `rtk git add -A && rtk git commit -m "Plan tunnels: tubes, cuttings, walls, portals and lights"`

---

### Task 4: Cut the cuttings out of the ground

**Files:**
- Create: `src/world/terrain/groundCuts.ts`
- Test: `tests/world/terrain/groundCuts.test.ts`

**Interfaces:**
- Consumes: `ClipPaths`, `differencePaths`, `toPolygons`, `ringsToPaths` and `Polygon` from
  `polygonOps.ts`; `pointInPolygons` from `roadSurface.ts`; `createSpatialGrid`.
- Produces:
  ```ts
  export interface GroundCuts { readonly paths: ClipPaths; readonly bounds: Bounds; contains(x: number, z: number): boolean; overlaps(box: Bounds): boolean }
  export function createGroundCuts(paths: ClipPaths): GroundCuts | null; // null when empty
  export type ToWorldXZ = (x: number, y: number, z: number, out: { x: number; z: number }) => void;
  export function planeToWorld(anchorX: number, anchorZ: number): ToWorldXZ; // a plane laid by a -90 degree turn about x
  export function* subtractCutsJob(geometry: THREE.BufferGeometry, cuts: GroundCuts, toWorld?: ToWorldXZ): Generator<void, THREE.BufferGeometry, void>;
  export function subtractCuts(geometry: THREE.BufferGeometry, cuts: GroundCuts, toWorld?: ToWorldXZ): THREE.BufferGeometry;
  export function subtractCutsFromArea<T extends WorldArea>(area: T, cuts: GroundCuts): T[];
  ```

- [ ] **Step 1: Write the failing tests.** Use one cut: the square from (-5,-5) to (5,5).
  - `returns no cuts for no paths`: `createGroundCuts([]) === null`.
  - `answers contains inside and outside, and far outside its extent`: (0,0) is inside, and
    (20,0), (-10000,0) and (0,10000) are outside.
  - `leaves geometry the cuts do not reach untouched`: for a `PlaneGeometry` far from the
    cut (laid in XZ), `subtractCuts` returns the same object.
  - `cuts a hole in a flat XZ grid`: for a 40 m `PlaneGeometry`, rotated and translated into
    XZ with 4 m cells, the result's triangle area in XZ is `1600 - 100` within 0.01. No
    triangle's centroid is inside the cut.
  - `interpolates heights and colours on the new edges`: for a sloped grid (`y = x * 0.1`)
    with a `color` attribute, every output vertex has `y === x * 0.1` within 1e-5, and its
    colour lies between the input's.
  - `cuts a plane in its own frame`: an unrotated `PlaneGeometry` with
    `planeToWorld(100, 200)` has its hole at world (100, 200), which is local (0, 0).
  - `keeps vertical faces outside the cut and drops those inside`: on an extruded box
    crossing the cut's edge, side faces whose XZ midpoint is inside are gone.
  - `splits an area the cut crosses into what is left`: a 40 x 10 rectangle crossed by the
    cut becomes two areas, each with the source's `id`, suffixed `:cut0` and `:cut1`, and
    the same `kind`.

- [ ] **Step 2: Run them to see them fail:** `rtk pnpm vitest run tests/world/terrain/groundCuts.test.ts`.

- [ ] **Step 3: Implement.**
  - Indexed input is read through its index.
  - A triangle whose XZ box misses `cuts.overlaps` is copied as it is.
  - Any other triangle is clipped with `differencePaths`, triangulated with
    `THREE.ShapeUtils.triangulateShape` (holes included), and gets every attribute
    barycentrically from its source triangle.
  - A triangle with XZ area under 1e-6 m² is kept only if its XZ centroid is outside.
  - The result is non-indexed only when something was clipped.
  - `contains` uses a spatial grid over `toPolygons(paths)` bounds and then
    `pointInPolygons`.
  - Yield every ~2000 triangles.

- [ ] **Step 4: Run the tests to see them pass.**

- [ ] **Step 5: Commit.** `rtk git add -A && rtk git commit -m "Subtract cuttings from ground geometry and areas"`

---

### Task 5: Physics in the tunnel, and the drive-through test

**Files:**
- Create: `src/world/roads/tunnelGround.ts`
- Test: `tests/world/roads/tunnelGround.test.ts`, `tests/physics/tunnelDriving.test.ts`

**Interfaces:**
- Consumes: `TunnelPlan` (Task 3), `BridgeCollider`, `sampleRoadElevation`, `createSpatialGrid`.
- Produces:
  ```ts
  export interface TunnelSpot { kind: TunnelRunKind; floor: number }
  export interface TunnelFootprints { at(x: number, z: number): TunnelSpot | null }
  export function createTunnelFootprints(plan: TunnelPlan, profiles: ReadonlyMap<string, RoadElevationProfile>): TunnelFootprints | null;
  export function composeGroundHeight(terrain: number, road: number | null, spot: TunnelSpot | null, maxHeight: number): number;
  export function tunnelColliders(plan: TunnelPlan): BridgeCollider[];
  ```

- [ ] **Step 1: Write the failing tests** in `tunnelGround.test.ts`:
  - `is today's answer outside any tunnel`: with `spot` null, the result is
    `max(terrain, road)`, or `terrain` when `road` is null.
  - `stands on the road in a cutting`: `(10, -4, { kind: 'cutting', floor: -4 }, 0)` gives
    -4.
  - `stands on the shoulder of a cutting`: `(10, null, { kind: 'cutting', floor: -4 }, 0)`
    gives -4.
  - `stands on the road in a tube when the query is under the hill`:
    `(10, -6, { kind: 'tube', floor: -6 }, -5)` gives -6.
  - `stands on the hill over a tube when the query reaches it`: with `maxHeight` 11 the
    result is 10, and with `Infinity` it is 10. This pins the Review Focus "spawn over a
    tube".
  - `floors a footprint at the nearest tunnel road`: `createTunnelFootprints` over the Task 3
    fixture's plan gives `at(0, 100)` as `{ kind: 'tube', floor ≈ tube height }`,
    `at(0, -20)` as a cutting, and `at(50, 100)` as null.
  - `walls and roofs the tube`: `tunnelColliders` boxes cover the ceiling of the fixture's
    tube. Casting up from (0, floor + 1, z) every 10 m along it, a ray hits a box whose
    bottom is within 0.1 of `floor + TUNNEL_HEADROOM`. Wall boxes stand at
    `±(width / 2 + TUNNEL_SHOULDER + TUNNEL_WALL_THICKNESS / 2)`. Every id starts with
    `tunnel:`.

  In `tests/physics/bridgeLayer.test.ts`:
  - `makes tunnel colliders bodies the camera boom casts against`: hand the layer one
    `tunnel:` collider at the focus. Its body's collider category includes
    `CATEGORY_BUILDINGS`, and `world.raycast(..., CATEGORY_BUILDINGS)` from below it hits
    it.

  In `tests/physics/tunnelDriving.test.ts`, after the shape of `terrainDriving.test.ts`:
  - Build the Task 2 fixture with a wood over z = 50 to 150, plan it, and set
    `world.setGroundHeight((x, z, maxHeight) => composeGroundHeight(terrainHeightAt({ x, z }, terrain), roadElevationAtPoint(x, z, profiles, 0, maxHeight), footprints.at(x, z), maxHeight))`.
  - Add each of `tunnelColliders(plan)` as a static body built as `physics/bridgeLayer.ts`
    builds one.
  - `drives through the tunnel and out the far side`: a car starts at (0, 0.6, -140) with
    full throttle. Within 30 s simulated it passes z = 100 with `y` below the wood's top
    minus 4, and it reaches z > 300 with `y` within 1 m of the north approach's surface.
  - `stays on the wood over the tunnel`: a car started on the wood at (0, wood + 0.6, 100),
    driving along x, stays within 1 m above the wood for 3 s.

- [ ] **Step 2: Run them to see them fail:**
  `rtk pnpm vitest run tests/world/roads/tunnelGround.test.ts tests/physics/tunnelDriving.test.ts`.

- [ ] **Step 3: Implement.**
  - `composeGroundHeight`: in a cutting, `road ?? floor`. In a tube, today's answer when
    `maxHeight >= terrain`, else `road ?? floor`.
  - `createTunnelFootprints`: a spatial grid over each run's strip. The floor is
    `sampleRoadElevation` at the point's projection onto the nearest run.
  - `tunnelColliders`: boxes along each wall segment from `floor` to `top`
    (`TUNNEL_WALL_THICKNESS` thick); ceiling slabs (`TUNNEL_ROOF` thick) over each tube
    segment's full wall-to-wall width; one box per end wall; and portal headwalls from
    `ceiling` to `top`. Box orientation follows `bridgeDeckColliders`.

- [ ] **Step 4: Run the tests to see them pass.** If the car stalls on a ramp, check the
  6% grade and the wheel-ray reach before changing a constant.

- [ ] **Step 5: Commit.** `rtk git add -A && rtk git commit -m "Ground and colliders inside tunnels, and a car that drives through one"`

---

### Task 6: Tunnel meshes, sunless materials and the road inside

**Files:**
- Create: `src/world/roads/tunnelGeometry.ts`
- Modify: `src/world/roads/roadStyle.ts` (`getOrCreateRoadMaterial`),
  `src/world/roads/roadMarkings.ts` (`takesMarkings`)
- Test: `tests/world/roads/tunnelGeometry.test.ts`, `tests/world/roads/roadStyle.test.ts`,
  `tests/world/roads/roadMarkings.test.ts`

**Interfaces:**
- Consumes: `TunnelPlan` (Task 3); `buildLineRailingGeometry` and `createRailingMaterial`
  from `bridgeRailings.ts`; `createSceneLightingUniforms` and `SCENE_LIGHTING_PARS_GLSL`.
- Produces:
  ```ts
  export interface TunnelGeometry { walls: THREE.BufferGeometry | null; ceilings: THREE.BufferGeometry | null; ends: THREE.BufferGeometry | null; parapets: THREE.BufferGeometry | null; lights: Array<{ x: number; y: number; z: number }> }
  export function* buildTunnelGeometryJob(plan: TunnelPlan): Generator<void, TunnelGeometry, void>;
  export function createTunnelMaterial(kind: 'wall' | 'ceiling' | 'portal'): THREE.ShaderMaterial; // uSunResponse 0
  export function createTunnelLights(lights: TunnelGeometry['lights']): THREE.InstancedMesh | null;
  ```
  - `getOrCreateRoadMaterial(kind, cache, elevated, sunless = false)`
  - `takesMarkings(road, drivableTunnels?: ReadonlySet<string>)`

- [ ] **Step 1: Write the failing tests.**
  - `builds both walls, a ceiling and two portals for the fixture`: no geometry is null.
    The walls' bounding box spans z = 0 to 200 and x = ±(4 + `TUNNEL_SHOULDER`). The
    ceiling's maximum y is within 0.01 of the road plus `TUNNEL_HEADROOM`.
  - `faces the walls and ceiling inward`: every wall triangle's normal points toward x = 0,
    and every ceiling normal has y < 0.
  - `rails the top of a cutting and not a tube`: the `parapets` bounding box lies within the
    cutting runs' z range.
  - `takes no sun`: `createTunnelMaterial('wall').uniforms.uSunResponse.value === 0`, and
    `getOrCreateRoadMaterial('primary', cache, false, true)` is a different material from
    the sunlit one, with `uSunResponse` 0.
  - `paints a drivable tunnel`: `takesMarkings` on a tunnel is false with no set and true
    when its id is in the set. A path tunnel is false either way.

- [ ] **Step 2: Run them to see them fail.**

- [ ] **Step 3: Implement.**
  - Walls are quads between `floor` and `top` along each wall line.
  - The ceiling is a strip at its heights, wall to wall.
  - Ends are a portal headwall from `ceiling` to `top`, out to the cutting walls, or a
    closed end wall.
  - Parapets run along cutting wall tops through `buildLineRailingGeometry`.
  - Colours: walls a light tiled concrete, the ceiling dark, portals bare concrete.
  - Lights are an `InstancedMesh` of small emissive boxes in a `MeshBasicMaterial`, which
    needs no light uniforms.
  - The road material's `sunless` variant is cached under its own key.

- [ ] **Step 4: Run the tests to see them pass.**

- [ ] **Step 5: Commit.** `rtk git add -A && rtk git commit -m "Draw tunnel walls, ceilings, portals and lights out of the sun"`

---

### Task 7: Build tunnels into the world

**Files:**
- Modify: `src/world/threeWorld.ts` (`buildSurfacesInto` and the `ThreeWorld` interface)
- Test: `tests/world/threeWorld.test.ts`

**Interfaces:**
- Consumes: everything from Tasks 1 to 6.
- Produces: `ThreeWorld.getTunnelFootprints(): TunnelFootprints | null`. The scene group is
  named `world:tunnels`, with meshes `world:tunnel-walls`, `world:tunnel-ceilings`,
  `world:tunnel-ends`, `world:tunnel-parapets` and `world:tunnel-lights`.

- [ ] **Step 1: Write the failing tests** in the existing hidden-roads `describe`:
  - Rewrite `does not draw a tunnel by default...` into
    `draws a drivable tunnel in a tube and keeps a path tunnel hidden`. A `primary` tunnel
    and a `footway` tunnel are added. The primary one's ribbon is in `world:roads`,
    `world:tunnels` holds walls and ceilings, and the footway draws nothing.
  - `keeps a passage under a building hidden`: a 20 m `service` tunnel inside a building
    footprint gives no `world:tunnels` and no ribbon for it.
  - `cuts the cutting out of the flat ground and the water under it`: the ground plane mesh
    and the `world:water-fallback` mesh cover no point at the middle of a cutting, and still
    cover a point 50 m to the side.
  - `cuts the cutting out of landuse over it`: a park over the cutting covers no point in it.
  - `stands no tree or lamp in a cutting`: build with trees and lamps on, and no instance
    matrix of either lies inside the cutting footprint.
  - `answers the tunnel footprints for physics`: after the build,
    `world.getTunnelFootprints()?.at(0, 100)?.kind === 'tube'`.
  - `adds the tunnel's colliders to the bridge colliders`: some id from
    `world.getBridgeColliders()` starts with `tunnel:`.
  - `builds a world with no tunnel exactly as before`: with no tunnel roads,
    `getTunnelFootprints()` is null, and the ground plane geometry is still the indexed
    `PlaneGeometry`.

  Also update the debug-override test: a drivable tunnel is now drawn without the override,
  so use a `footway` tunnel there.

- [ ] **Step 2: Run them to see them fail:**
  `rtk pnpm vitest run tests/world/threeWorld.test.ts -t "hidden"`.

- [ ] **Step 3: Implement**, in this order in `buildSurfacesInto`:
  1. After `nearbyRoads`, compute
     `drivableTunnels = drivableTunnelIds(nearbyRoads, (x, z) => isInsideAnyBuilding(x, z, data.buildings))`.
     Pass it to `isSurfaceVisible` for `visibleRoads`, and to `takesMarkings`.
  2. Move the `buildRoadElevationProfilesJob` call (with
     `drivableTunnel: (road) => drivableTunnels.has(road.id)`) ahead of the ground block,
     keeping its `if (roads)` guard. Then run `planTunnelsJob` over the profiles with
     `tunnel` set. Pass `groundAt = (x, z) => terrainHeightAtXZIndexed(x, z, terrainIndex())`
     and `coveredAt` = inside a building, or on the carriageway of an at-grade visible road.
     Use a carriageway index from `carriagewayIndex.ts` if one fits; otherwise a spatial
     grid of buffered at-grade strips. Then
     `cuts = createGroundCuts(plan.cuttings)`.
  3. When `cuts` is set, apply `subtractCutsJob` to:
     - each ground-mesh piece;
     - the flat plane, with `planeToWorld(anchorX, anchorZ)`;
     - the water fallback plane, with the same;
     - each park and water area, through `subtractCutsFromArea` before it is built;
     - the sidewalk polygons (`planTileSidewalk`'s result), with `differencePaths` against
       `cuts.paths` before they are triangulated, since an at-grade run's pavement reaches
       one sample into the dip.
  4. Skip any tree, lamp, shelter, post box, signal and bench whose base is
     `cuts.contains`. Thread a `blocked(x, z)` predicate into each placement that does not
     already take one.
  5. Draw the tunnel ribbons with `getOrCreateRoadMaterial(..., sunless = true)` where
     `road.structure === 'tunnel'`.
  6. Build `world:tunnels` from `buildTunnelGeometryJob(plan)`. The tube casts shadows and
     receives none. Every mesh carries the tunnel road's inspection record.
  7. `staging.bridgeColliders.push(...tunnelColliders(plan))`. Stage the footprints with the
     profiles, and swap them in where `bridgeColliders` is swapped (around line 4279).
  8. Add `getTunnelFootprints` to the world object next to `getBridgeColliders`.

- [ ] **Step 4: Run the whole file, then `rtk pnpm check`.** Expected: PASS. Fix any other
  test that pinned "tunnels are hidden" by switching it to a `footway` or passage tunnel,
  and name each one in the commit message.

- [ ] **Step 5: Commit.** `rtk git commit -am "Build drivable tunnels into the world"`

---

### Task 8: The runtime, water, and the browser check

**Files:**
- Modify: `src/game/nackaRuntime.tsx` (the `setGroundHeight` callback near line 2071, and the
  car-sink and swim checks that read `waterSurfaceAt`)
- Create: `src/game/tunnelDebugBridge.ts`, `e2e/tunnels.spec.ts`
- Test: `tests/game/tunnelDebugBridge.test.ts`

**Interfaces:**
- Consumes: `composeGroundHeight` (Task 5) and `ThreeWorld.getTunnelFootprints` (Task 7).
- Produces: `window.__NACKA_TUNNELS__`, installed only under `?dev=1`, as
  `busRiderDebugBridge.ts` is:
  ```ts
  export interface NackaTunnelBridge { schemaVersion: 1; tubes(): Array<{ roadId: string; x: number; y: number; z: number; terrain: number }>; groundAt(x: number, z: number, maxHeight: number): number }
  export function installTunnelDebugBridge(options: { target?: Window; search?: string; tubes: NackaTunnelBridge['tubes']; groundAt: NackaTunnelBridge['groundAt'] }): (() => void) | null;
  ```

- [ ] **Step 1: Write the failing tests.**
  - `installs only under ?dev=1`: with `search` `''` it returns null and sets nothing; with
    `'?dev=1'` it sets `__NACKA_TUNNELS__`, and the dispose function removes it. Mirror the
    bus rider bridge's own test.
  - Create `e2e/tunnels.spec.ts`, tagged `@lean`, set up like `street-follow.spec.ts`
    (resume on foot, 480x360, `gotoWorldReady(page, '/?dev=1', { start: false })`). Poll
    `tubes()` until it is non-empty, with a 60 s timeout. For the first tube:
    - `terrain - y > TUNNEL_DEPTH - 1`;
    - `groundAt(x, z, y + 1)` is within 0.5 of `y`;
    - `groundAt(x, z, Infinity)` is within 0.5 of `terrain`.

    Resume at `START_LOCATION`. If no tube is built there, use the nearest in-scope tunnel
    to the start that `tubes()` reports from a dev build, and comment where its
    coordinates came from.

- [ ] **Step 2: Run the unit test to see it fail.** Then run the spec on its own,
  `rtk pnpm exec playwright test e2e/tunnels.spec.ts --trace off`, and see it fail. A single
  spec needs no ask.

- [ ] **Step 3: Implement.**
  - The ground callback becomes `composeGroundHeight(terrain, roadHeight, world.getTunnelFootprints()?.at(x, z) ?? null, maxHeight)`.
    Keep the existing early return for no profiles.
  - Wherever a body's sinking or swimming is decided from `waterSurfaceAt(x, z)`, treat it
    as dry when the footprint at (x, z) is a `tube` and the body's y is below
    `terrain - TUNNEL_ROOF`.
  - Install the bridge next to the bus rider bridge. `tubes()` reads the middle of each
    tube run from the world's plan.

- [ ] **Step 4: Run the unit test, the spec, and `rtk pnpm check`.** Expected: PASS.

- [ ] **Step 5: Commit.** `rtk git add -A && rtk git commit -m "Stand in tunnels at runtime, and check the real map's tunnels in the browser"`

---

### Task 9: Measure, look, and write it down

**Files:**
- Create: `docs/logs/2026-11-17-drivable-road-tunnels.md` (from `docs/logs/TEMPLATE.md`)
- Modify: `docs/PROGRESS.md`, `docs/todo/rendering.md`, `docs/todo/play.md`,
  `docs/todo/elevation.md`, `src/world/roads/surfaceVisibility.ts` (module doc)

- [ ] **Step 1: Run `rtk pnpm perf:build`** and compare it with Task 1's baseline. Record
  build time, slices, the longest slice, and the new fingerprint. If the longest slice grew
  by more than 1 ms, find the step and slice it before going on.

- [ ] **Step 2: Count on the cached map**, with a throwaway script in the scratchpad that
  runs `drivableTunnelIds` and `planTunnels` over the shipped `WorldData`. Record:
  - drivable tunnels, passages and path tunnels;
  - tube and cutting metres;
  - portals and end walls;
  - cuttings that run into a junction;
  - the 2 tunnel pieces touching water: whether they are tubes, and how deep under the lake
    surface.

  Check the passage threshold. If any motorway or trunk way, or any way over 60 m, comes
  out wrong, adjust `PASSAGE_MAX_LENGTH` with a test.

- [ ] **Step 3: Look at it.** With `rtk pnpm dev` and `rtk pnpm screenshot`, take a
  screenshot from the cutting into a portal, one from inside a tube, and one of the same
  portal with Hills set to Real. Over real ground, compare the approach depth with the
  DEM's own cut at that portal: the spec's measured risk. If the approach reads more than
  about 2 m too deep, relax the cap within a ramp length of the portal (spec section 1) and
  add a test.

- [ ] **Step 4: Write the session log** with all of the above. Update PROGRESS.md and the
  todo files:
  - tunnels are done;
  - "A vehicle cannot drive into a tunnel" in `elevation.md` is resolved;
  - add follow-ups for building passages, foot and cycle underpasses, the bus through
    tunnels, and rails next.

  Rewrite the `surfaceVisibility.ts` header for the new tunnel branch.

- [ ] **Step 5: Run the done gate.** Run `rtk pnpm check` and `rtk pnpm test:lean`, and
  report the counts.

- [ ] **Step 6: Commit and push.**
  `rtk git add -A && rtk git commit -m "Session log and docs for drivable tunnels" && rtk git push`
