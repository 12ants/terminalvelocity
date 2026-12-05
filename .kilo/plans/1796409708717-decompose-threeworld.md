# Plan: decompose `src/world/threeWorld.ts`

Status: proposed 2026-12-05. Source of truth for what exists: `docs/PROGRESS.md`.
Motivation: `docs/suggestions/architecture.md` P0 "Decompose `threeWorld.ts`".

## Goal

Reduce `src/world/threeWorld.ts` (6,857 lines) to the `ThreeWorld` interface, a thin
`createThreeWorld` that wires modules together, and re-exports of the public symbols. Move the
~2,700 lines of exported geometry builders and the ~4,085-line `createThreeWorld` body into
per-layer modules under `src/world/build/`. No behaviour change.

## Resolved decisions

- **Scope**: full decomposition, delivered in ordered phases; each phase is independently
  mergeable and behaviour-preserving.
- **Shared state**: one explicit mutable `WorldBuildState` container created in
  `createThreeWorld`; extracted coordinators are generator functions taking `(state, ...args)`.
- **Layout**: per-layer modules (list below), not one module per function and not four coarse files.

## Invariants that must hold (do not regress)

- `world/` must not import from `game/` (AGENTS.md layering rule).
- Build work stays sliced through `buildScheduler`; the chunk constants (`ROAD_CHUNK`,
  `AREA_CHUNK`, `FACADE_RECORD_CHUNK`, `BUILDING_MESH_CHUNK`, `SKYLINE_RECORD_SLICE_MS`, …) are
  unchanged. `estimateBuildSteps` keeps reading the same constants.
- Facade, roof, plinth, rooftop, skyline and lamp-pool materials stay shared for the world's
  lifetime and are never disposed per rebuild (PROGRESS.md "Things that bite").
- `pnpm perf:build` fingerprint (flat world) is byte-identical before and after every phase.
- Public imports keep working. Re-export from `threeWorld.ts` rather than editing consumers:
  `createThreeWorld`, `ThreeWorld`, `DOORSTEP_STEP_REACH`, `WorldBuildCounts`,
  `WorldBuildDiagnostics`, `WorldLogSink`, `DEFAULT_WORLD_FEATURES`, `MAX_BUILDING_DRAW_DISTANCE`,
  `MAX_TERRAIN_DRAW_DISTANCE`, `roadDeckSamples`, `buildRoadGeometry`, `roadSurfaceElevation`,
  `roadRenderOrder`, `PAVED_PATH_MIN_DENSITY`, `PEDESTRIAN_STREET_WIDTH`, `repavePaths`,
  `atGradeCarriagewayTest`, `atGradeCarriagewayTestJob`, `buildBuildingGeometry`,
  `buildRoofGeometry`, `buildShorelineGeometry`, `buildShallowsGeometry`.
  (Consumers today: `src/game/nackaRuntime.tsx`, `src/game/places/placeLayer.ts`,
  `src/performance/performanceCapture.ts`, `src/world/render/shaderWarmup.ts`, and tests under
  `tests/world/`.)
- Comments explain "why", matching the existing house style.

## Target module map (`src/world/build/`)

| Module | Moves (representative) |
| --- | --- |
| `geometry/roadGeometry.ts` | `RoadDeckSamples`, `roadDeckSamples`, `buildRoadGeometry`, `deckThicknessProfile`, `extrudeDeckUnderside`, `ROAD_LAYER`, `roadSurfaceElevation`, `roadRenderOrder`, `pierWaterDeck`, `atGradeCarriagewayTest(Job)` + private helpers |
| `geometry/repave.ts` | `PAVED_PATH_MIN_DENSITY`, `PAVEABLE_PATH_KINDS`, `PEDESTRIAN_STREET_WIDTH`, `repavePaths` |
| `geometry/buildingGeometry.ts` | `buildBuildingGeometry`, `buildRoofGeometry`, `pitchedRoofGeometryAt`, `createRooftopDetailMesh`, `polylineLength` |
| `geometry/shoreGeometry.ts` | `buildShoreBands`, `buildShorelineGeometry`, `buildShallowsGeometry`, `endBandsOnSeams`, `holdableWidth`, `clearanceToRing`, `standOnGround`, `areaGeometry` |
| `geometry/groundGeometry.ts` | `MAX_BUILDING_DRAW_DISTANCE`, `MAX_TERRAIN_DRAW_DISTANCE`, `withinDrawDistance`, `anyPointWithinDrawDistance`, `groundPlaneGeometry`, `tonedGroundPlaneGeometry`, `groundMaterial`, `LANDUSE_COLORS`, `landuseColor` |
| `geometry/instanceMeshes.ts` | `createObjectInstances`, `createTreeInstances`, `createBusStopInstances`, `createMailboxInstances` + their private helpers |
| `state.ts` | `WorldBuildState` (all shared `let`s + `brokenLightIds`), per-snapshot caches (`buildingMetrics*`, `densityGridFor`, `skylineCellsFor`, `buildingLooksFor`, `buildingTerrainIndexFor`, `facadeRecordsFor`, …), `emptyBuildCounts`, `createStreetBuild` |
| `skyline.ts` | skyline state + `planSkyline`, `pumpSkyline`, `pumpMissingSkyline`, `buildSkylineCell`, `ensureSkylineFor`, `coverSkylineFor`, `applySkylineVisibility`, `disposeSkylineEntry` |
| `buildingsLayer.ts` | `buildBuildingsInto`, `computeNearTier`, `createBuildingsRenderer`, `disposeBuildingsLayer`, building record/look/roof helpers |
| `surfacesLayer.ts` | `buildSurfacesInto` + road/water/park/terrain helpers it owns |
| `streetLayer.ts` | `buildStreetInto`, `rebuildStreetJob`, `streetTarget`, `streetShownNear`, `adoptStreet`, `disposeStreetLayer`, `startStreetIfDue` |
| `jobs.ts` | `rebuildAllJob`, `rebuildBuildingsJob`, `uploadStagedJob`, `warmShadersJob`, `startRebuildAll`, `startQueued` |
| `records.ts` | `buildingRecord`, `areaRecord` (inspection) |

`threeWorld.ts` keeps: the `ThreeWorld` interface, `WorldBuildCounts`/`WorldBuildDiagnostics`/
`WorldLogSink` types, `DEFAULT_WORLD_FEATURES`, `DOORSTEP_STEP_REACH`, `createThreeWorld` (state
construction + method wiring), and the re-exports above.

## Phases

### Phase 0 — Baseline and guard
1. Branch: `refactor/decompose-threeworld`.
2. `pnpm check` (record counts). `pnpm test:lean` — note the two known pre-existing `@lean`
   failures on clean `main` (`e2e/street-follow.spec.ts` curtain, `e2e/tunnels.spec.ts` sleepers);
   they are not caused by this work.
3. `pnpm perf:build` — save the fingerprint line and build time to a scratch file for before/after
   comparison each phase.

### Phase 1 — Extract exported geometry builders (lowest risk)
Create `geometry/*` modules, move the functions and their private helpers, and re-export from
`threeWorld.ts`. `createThreeWorld` is untouched except for imports.
Verify: `pnpm check`; `pnpm perf:build` fingerprint unchanged.

### Phase 2 — Introduce `WorldBuildState`
Define `WorldBuildState` in `state.ts` holding every shared `let` and the caches. In
`createThreeWorld`, construct it and replace the `let` declarations with `state.x` mechanically.
Move the cache closures to `state.ts` as functions of the state. No behaviour change.
Verify: `pnpm check`; fingerprint unchanged.

### Phase 3 — Extract skyline coordinator
Move skyline state and functions to `skyline.ts`, threading `state`. `createThreeWorld` calls
`skyline.*`.
Verify: `pnpm check`; fingerprint unchanged; `pnpm test:lean`.

### Phase 4 — Extract buildings layer
Move `buildBuildingsInto`, `computeNearTier`, renderer, disposal and building helpers to
`buildingsLayer.ts`.
Verify: `pnpm check`; fingerprint unchanged; `pnpm test:lean`.

### Phase 5 — Extract surfaces/roads layer
Move `buildSurfacesInto` and its helpers to `surfacesLayer.ts`.
Verify: `pnpm check`; fingerprint unchanged; `pnpm test:lean`.

### Phase 6 — Extract street detail layer
Move `buildStreetInto`, `rebuildStreetJob`, street targeting/adoption/disposal to `streetLayer.ts`.
Verify: `pnpm check`; fingerprint unchanged; `pnpm test:lean`.

### Phase 7 — Extract jobs orchestration and finalize
Move `rebuildAllJob`, `rebuildBuildingsJob`, `uploadStagedJob`, `warmShadersJob`, `startRebuildAll`,
`startQueued` to `jobs.ts`; move inspection records to `records.ts`. Reduce `threeWorld.ts` to the
interface, `createThreeWorld` wiring, and re-exports.
Verify: `pnpm check`; fingerprint unchanged; `pnpm test:lean`; confirm `threeWorld.ts` line count
is a small fraction of the original.

## Per-phase definition of done

- `pnpm check` green (lint + typecheck + Vitest).
- `pnpm perf:build` fingerprint identical to the Phase 0 capture.
- `pnpm test:lean` no new failures beyond the two documented pre-existing ones.
- No `world/` -> `game/` import introduced.
- Session log entry added under `docs/logs/` per AGENTS.md; `docs/PROGRESS.md` updated at the end.

## Risks and mitigations

- **State-threading mistakes cause silent behaviour drift.** Mitigate with the `perf:build`
  fingerprint every phase and the existing `tests/world/threeWorld.test.ts` (4,747 lines).
- **Skyline / scheduler correctness** is the most sensitive extraction; land it alone (Phase 3)
  behind the fingerprint and `@lean` gate.
- **Material lifetime regressions** (per-rebuild disposal) would recompile shaders; the shared
  `sharedMaterials` set and `facadeMaterials` map move intact and are asserted by unchanged tests.
- **E2E noise under software WebGL** makes `@lean` slow and two specs red on `main`; treat those
  two as the baseline, not as regressions.

## Out of scope

- Decomposing `src/game/nackaRuntime.tsx` (separate suggestion/plan).
- Any behavioural, visual, or performance change.
- Renaming or moving the public API surface beyond re-exports.

## Open questions

- None material. If a phase surfaces a genuine circular dependency between layers, prefer a small
  shared `state.ts` accessor over reordering the phases.