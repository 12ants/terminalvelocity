# Decompose threeWorld.ts: phase 1, extract the geometry builders

Date: 2026-12-05
Branch: `refactor/decompose-threeworld` (open)
Worktree: none (in place)

## Scope

Implement [`docs/plans/2026-12-05-decompose-threeworld.md`](../plans/2026-12-05-decompose-threeworld.md),
the P0 architecture suggestion to split `src/world/threeWorld.ts` (6,857 lines) into per-layer
modules under `src/world/build/`, leaving `threeWorld.ts` as the interface plus `replace`/`pump`
orchestration. Delivered in phases; this entry covers **phase 1** (the exported geometry
builders), the lowest-risk phase.

## Phase 1: move the exported geometry builders

Moved the pure geometry builders and their private helpers out of `threeWorld.ts` into six
modules, re-exporting the public symbols from `threeWorld.ts` so no consumer changed:

- `world/build/geometry/roadGeometry.ts` — `roadDeckSamples`, `buildRoadGeometry`,
  `deckThicknessProfile`, `extrudeDeckUnderside`, `roadSurfaceElevation`, `roadRenderOrder`,
  `atGradeCarriagewayTest(Job)`, `polylineLength` and their constants.
- `world/build/geometry/repave.ts` — `repavePaths`, `PAVED_PATH_MIN_DENSITY`,
  `PEDESTRIAN_STREET_WIDTH`.
- `world/build/geometry/buildingGeometry.ts` — `buildBuildingGeometry`, `buildRoofGeometry`,
  `pitchedRoofGeometryAt`, `createRooftopDetailMesh`, `areaGeometry`.
- `world/build/geometry/shoreGeometry.ts` — `buildShorelineGeometry`,
  `buildShallowsGeometry`, `buildShoreBands`, `standOnGround`, `SHORELINE_WIDTH`.
- `world/build/geometry/groundGeometry.ts` — `groundPlaneGeometry`,
  `tonedGroundPlaneGeometry`, `groundMaterial`, `landuseColor`, `withinDrawDistance`,
  `anyPointWithinDrawDistance`, `MAX_BUILDING_DRAW_DISTANCE`, `MAX_TERRAIN_DRAW_DISTANCE`.
- `world/build/geometry/instanceMeshes.ts` — `createObjectInstances`, `createTreeInstances`,
  `createBusStopInstances`, `createMailboxInstances`, `ANCHOR_DRIFT`, `GRASS_FILL_MS`,
  `GRASS_FILL_BUSY_MS`, `TREES_PER_YIELD`.

Why re-export rather than edit consumers: the public surface is imported by
`nackaRuntime.tsx`, `placeLayer.ts`, `performanceCapture.ts`, `shaderWarmup.ts` and several
tests; re-exporting keeps the change behaviour-preserving and confined to the world layer.

`threeWorld.ts` shrank from 6,857 to 5,382 lines; the six new modules total 1,593 lines.

## Trade-offs and things left undone

- Phases 2–7 (the `WorldBuildState` object and the per-layer coordinators inside
  `createThreeWorld`) are **not** done. The remaining ~4,000-line `createThreeWorld` still
  holds the shared mutable state and the sliced build generators. Each remaining phase is a
  large, independently mergeable change; phase 1 is the safe first increment.
- `pierWaterDeck`, `RoadMeshBucket`, `buildTunnelsInto`, `buildRailDetailInto` and
  `buildRailsInto` stayed in `threeWorld.ts`: they are internal to the surfaces layer and
  move with it in phase 5.

## Verification

```
pnpm typecheck  # clean
pnpm lint       # clean
pnpm test (baseline, before changes)  # 291 files, 3459 passed, 3 skipped
pnpm test (affected 7 files)          # 7 files, 235 passed
pnpm perf:build # fingerprints 02dfb173 / 8265b05c / 1136c2dc / a1a5230c, identical to baseline
```

The `perf:build` world and street fingerprints are byte-identical to the pre-change baseline,
so the flat-world build is unchanged.

## Follow-ups

- Phases 2–7 of [`docs/plans/2026-12-05-decompose-threeworld.md`](../plans/2026-12-05-decompose-threeworld.md).
- Run the full `pnpm test` and `pnpm test:lean` before merging; the full unit run is ~12 min on
  this host.