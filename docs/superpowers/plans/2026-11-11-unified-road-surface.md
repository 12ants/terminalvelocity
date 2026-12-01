# Unified Road Surface Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Draw the road network as one unioned surface with rounded junctions, strip markings, sidewalks grown from the kerb and railings only on a bridge's outside.

**Architecture:** A pure, tile-sliced planner turns at-grade ways into polygons (buffer, union, close) with `clipper-lib`; a mesher triangulates them onto the ground; markings are separate strips painted only where no other carriageway covers them. Decks keep their per-way slabs on the elevation profiles, so physics is untouched.

**Tech Stack:** TypeScript, three.js 0.185, `clipper-lib` 6.4.2 (new), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-11-unified-road-surface-design.md`

**Execution:** native, in the session that wrote it, without a review stop (the requester chose "build it through").

## Global Constraints

- pnpm only. `pnpm check` and `pnpm test:lean` before claiming done; report the counts.
- `src/world/` must not import from `src/game/`. `@/...` across folders, `./x` within one.
- Build work stays sliced: every planner is a generator that yields at least once a tile.
- Coordinates are local metres (`LocalPoint`); the clipper works in integer centimetres and nothing outside `polygonOps.ts` sees them.
- Spatial indexes key cells by a flat integer and range-check before building a key.
- Comments say why, not what. No emojis or em-dashes in docs.
- `SURFACE_TILE = 128`, `CLOSE_RADIUS = 3`, `KERB_HEIGHT = 0.1` (unchanged), split tolerance 2 cm.
- Physics contract unchanged: `RoadElevationProfile`, `roadElevationAtPoint`, `BridgeCollider`.

## Review Focus

1. **Tile seams.** A way crossing a tile edge is one surface: both tiles put the same vertices on the shared edge, and nothing is drawn twice. Test in Task 2.
2. **Landuse banks on the flat world.** A surface triangle spanning the edge of a wood is split until it lies on the bank, not through it. Test in Task 3.
3. **Ramp feet and water.** A lifted way contributes only its at-grade stretch to the union: no asphalt polygon under a bridge, on the water or under a deck. Test in Task 5.
4. **A way with two points, a zero-length way, a way with a repeated point.** The planner drops or tolerates them; it never throws and never emits an empty ring. Test in Task 1 and 2.
5. **Walkers and furniture.** `topAt` answers the kerb height on a sidewalk and null on the carriageway; nothing is placed on asphalt. Test in Task 6.

---

### Task 1: Polygon operations

**Files:**
- Create: `src/world/roads/polygonOps.ts`, `src/world/roads/clipper-lib.d.ts`
- Test: `tests/world/roads/polygonOps.test.ts`
- Modify: `package.json` (`pnpm add clipper-lib@6.4.2`)

**Interfaces (produces):**

```ts
export interface Polygon { outer: LocalPoint[]; holes: LocalPoint[][] }
export type ClipPaths = ReadonlyArray<ReadonlyArray<{ X: number; Y: number }>>;
export interface Box { minX: number; minZ: number; maxX: number; maxZ: number }
export function bufferPolylines(lines: ReadonlyArray<readonly LocalPoint[]>, halfWidth: number): ClipPaths;
export function unionPaths(paths: ClipPaths): ClipPaths;
export function offsetPaths(paths: ClipPaths, delta: number): ClipPaths;   // round joins
export function differencePaths(subject: ClipPaths, clip: ClipPaths): ClipPaths;
export function clipToBox(paths: ClipPaths, box: Box): ClipPaths;
export function toPolygons(paths: ClipPaths): Polygon[];                   // outer rings with their holes, metres
export function polygonArea(polygon: Polygon): number;
```

- [ ] Tests: a 10 m line buffered by 2 has area within 2% of `10*4 + pi*4`; two crossing buffers union to one polygon; `offsetPaths(x, 3)` then `-3` of an L-shape keeps its area within 1% and gains vertices at the inside corner; `differencePaths` of a square and a smaller one gives one polygon with one hole; a line of one point or of two equal points buffers to nothing.
- [ ] Implement, run `pnpm test -- polygonOps`, commit.

### Task 2: Surface planner

**Files:**
- Create: `src/world/roads/roadSurface.ts`
- Test: `tests/world/roads/roadSurface.test.ts`

**Interfaces (produces):**

```ts
export const SURFACE_TILE = 128;
export const CLOSE_RADIUS = 3;
export type SurfaceLayer = 'carriageway' | 'paved' | 'gravel' | 'pier';
export interface SurfaceWay {
  points: readonly LocalPoint[];
  halfWidth: number;
  layer: SurfaceLayer;
  /** Sidewalk beyond each kerb, metres; 0 for none. Carriageways only. */
  pavement: number;
}
export interface SurfaceTile {
  box: Box;
  carriageway: Polygon[];
  sidewalk: Polygon[];   // pavement bands minus the carriageway, plus paved footways
  gravel: Polygon[];
  pier: Polygon[];
}
export function* planRoadSurfaceJob(ways: readonly SurfaceWay[], options?: { focus?: { x: number; z: number; radius: number } }): Generator<void, SurfaceTile[], void>;
export function planRoadSurface(ways: readonly SurfaceWay[], options?: ...): SurfaceTile[];
```

- [ ] Tests: a crossroads of two 8 m streets is one carriageway polygon whose area exceeds the two strips' union by the four fillets; two parallel one-way strips 2 m apart become one polygon with no hole; a roundabout ring with three arms keeps exactly one hole; a street with `pavement: 2.5` has a sidewalk polygon that does not overlap the carriageway (area of intersection 0) and whose area is close to `2 * 2.5 * length`; a way crossing `x = 128` yields two tiles whose carriageway polygons share the two vertices on the edge to the centimetre; degenerate ways emit nothing and do not throw.
- [ ] Implement (per tile: stretches inside the padded box, buffer by `halfWidth + CLOSE_RADIUS` grouped by width, union, offset back, clip to box; a `yield` per tile and layer), run, commit.

### Task 3: Surface mesh

**Files:**
- Create: `src/world/roads/roadSurfaceMesh.ts`
- Test: `tests/world/roads/roadSurfaceMesh.test.ts`

**Interfaces (produces):**

```ts
export interface SurfaceGround {
  /** The height the surface lies at. */
  heightAt(x: number, z: number): number;
  /** Whether heightAt is a plane over this box, so no triangle in it needs splitting. */
  flatIn(box: Box): boolean;
}
/** Triangulated polygons with the road shader's attributes (unpainted). Null when empty. */
export function buildSurfaceGeometry(polygons: readonly Polygon[], ground: SurfaceGround): THREE.BufferGeometry | null;
```

- [ ] Tests: a square polygon over flat ground gives two triangles at `heightAt`; with a step in `heightAt` across its middle every triangle's centroid is within 2 cm of the ground and no edge is shared by a split and an unsplit triangle (count each undirected edge: interior ones twice); a polygon with a hole leaves the hole open; attributes `aRoadUV`, `aRoadSide`, `aRoadPaint` exist with paint weight 0.
- [ ] Implement with `THREE.ShapeUtils.triangulateShape` and edge-keyed midpoint splitting, run, commit.

### Task 4: Carriageway in the world

**Files:**
- Modify: `src/world/threeWorld.ts` (road block of `buildSurfacesInto`), `src/world/roads/roadStyle.ts`
- Test: `tests/world/threeWorld*.test.ts` as they exist, `tests/world/roads/roadStyle.test.ts`

- [ ] `roadStyle.ts`: one asphalt for `minor`, `major` and `highway` (colour `#2f3235`, no in-shader markings); delete the marking uniforms and shader branches, `ROAD_LANES`, `roadShadeToward`, the tip-dissolve alpha stays only for path ribbons that still use it.
- [ ] `threeWorld.ts`: build `SurfaceWay[]` from the visible roads (a profiled way gives only its stretches with |lift| under 0.3 m, each run extended 1 m into the lift), plan, mesh per tile into one mesh per layer and tile, render orders gravel < pier < carriageway < markings < crossings < decks. Lifted ways keep `buildRoadGeometry` as decks with paint weight 0. Remove the junction, corridor-fill, merge, shade and draw-ordering paths for ground roads.
- [ ] Render the roundabout, junction and ramps with the harness and compare with the spec's findings. Run `pnpm check`. Commit.

### Task 5: Markings

**Files:**
- Create: `src/world/roads/roadMarkings.ts`
- Test: `tests/world/roads/roadMarkings.test.ts`
- Modify: `src/world/threeWorld.ts`

**Interfaces (produces):**

```ts
export interface MarkingLine { offset: number; halfWidth: number; dash: number; gap: number; edge: boolean }
export function markingLinesFor(road: WorldRoad): MarkingLine[];
export interface MarkingContext {
  /** Whether another carriageway's own strip covers (x, z) at this height. */
  covered(road: WorldRoad, x: number, z: number, height: number): boolean;
  heightAt(road: WorldRoad, along: number, across: number, x: number, z: number): number;
}
export function* planRoadMarkingsJob(roads: readonly WorldRoad[], context: MarkingContext): Generator<void, THREE.BufferGeometry | null, void>;
export function createRoadPaintMaterial(): THREE.ShaderMaterial;
```

- [ ] Tests: a two-way secondary has a dashed centre line and no edge lines; a motorway carriageway has two edge lines and `floor(width / 3.75) - 1` dividers; with `covered` true over a stretch no vertex lies inside it; a slip road's edge line ends where `covered` (probed 0.5 m outside the line) begins; a way under 2 points yields null. The at-grade-stretch test of Review Focus 3 lives with the `SurfaceWay` builder in `threeWorld`.
- [ ] Implement, integrate (ground and deck ways alike, deck heights from the profile), render, commit.

### Task 6: Sidewalks and what stands on them

**Files:**
- Create: `src/world/roads/sidewalks.ts`
- Test: `tests/world/roads/sidewalks.test.ts`
- Modify: `src/world/threeWorld.ts` (street layer), `src/world/props/pavementOccupancy.ts`
- Delete at the end of the task: the prober and strip mesh in `src/world/roads/pavements.ts` (keep the constants and `takesPavement`, `pavementWidthFor`, `withPavingPattern`), their tests.

**Interfaces (produces):**

```ts
export interface SidewalkGround { roadAt(x: number, z: number): number; groundAt(x: number, z: number): number }
export function buildSidewalkGeometry(sidewalk: readonly Polygon[], carriageway: readonly Polygon[], ground: SidewalkGround): THREE.BufferGeometry | null;
export interface PavementIndex { topAt(x: number, z: number, ceiling?: number): number | null }
export function buildSidewalkIndex(geometries: readonly THREE.BufferGeometry[]): PavementIndex;
```

- [ ] Tests: a vertex on the carriageway's edge stands `KERB_HEIGHT` over `roadAt`, a back vertex 4 cm over `groundAt`; a kerb face exists along the shared edge and nowhere else; `topAt` is the interpolated top inside the band, null on the carriageway and outside, null above `ceiling`.
- [ ] Implement, integrate into the street layer (pavement widths from `pavementWidthFor`, density rule unchanged), pave `PavementOccupancy` from the carriageway polygons, render, `pnpm check`, commit.

### Task 7: Bridges

**Files:**
- Modify: `src/world/roads/bridgeRailings.ts`, `src/world/roads/roadCorridors.ts`, `src/world/threeWorld.ts`
- Test: `tests/world/roads/bridgeRailings.test.ts`

- [ ] `RAILING_MIN_LIFT = 1.2`: no post or rail below it. A post is dropped where a deck surface at its own height lies 1.5, 3 or 6 m outside it. Tests for both.
- [ ] `roadCorridors.ts` plans only between structures; its ground fills, merges and overlap bands go.
- [ ] Render the motorway bridge, `pnpm check`, commit.

### Task 8: Remove what is replaced, document, verify

- [ ] Delete `roadJunctions.ts` and whatever of `roadCorridors.ts`, `pavements.ts`, `threeWorld.ts` and the tests nothing reaches any more (`pnpm lint` and `pnpm typecheck` find the rest).
- [ ] `pnpm check`, `pnpm test:lean`, `pnpm perf:build` (compare with 1733 to 2408 ms a build, worst slice 23 to 53 ms, before).
- [ ] Session log in `docs/logs/`, `docs/PROGRESS.md`, `docs/todo/`, `AGENTS.md` and `CLAUDE.md` where they describe roads. Commit, push, open the PR.
