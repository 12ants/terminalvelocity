# Subtle terrain, seamless sidewalks, and staged world reveal

Date: 2026-12-07
Branch: `feat/subtle-world-loading` (open)
Worktree: none (in place)

## Scope

1. Improve how the world loads and streams: reduce jarring pop-in over bare terrain by
   staging primary surfaces before revealing, dissolve arriving layers smoothly, and make
   horizon fog transitions subtler.
2. Expand sidewalks and give all paved footpaths, plazas, and kerbs one coherent
   world-space concrete finish that does not warp along curved kerbs, with subtler kerb
   height, cross-slope, and ground blending.
3. Lower ground elevation mesh resolution and bring terrain and landuse colors, tint
   spread, surface patterns, and normal relief closer together so surfaces merge
   seamlessly.

## 1. Lower-resolution ground and cohesive ground/landuse palette

`elevation.ts`, `renderOptions.ts`, `groundMesh.ts`, `prefetch-world.mjs`:

- Stepped elevation grid spacing down one tier across presets (`coarse`: 32 m outer / 16 m
  inner at z13; `fine`: 16 m / 8 m at z13; `ultra`: 8 m / 4 m at z14;
  `ELEVATION_COARSE_INNER_REACH` 160 -> 192 m) and adjusted `groundMesh.ts`
  `COARSE_STEP` from 8 to 4 to keep 128 m outer ring cells over the 32 m grid.
- Updated `scripts/prefetch-world.mjs` to include `COARSE_INNER_ELEVATION_CELL_SIZE`.
- Increased fog density targets (`FOG_OPACITY_AT_DRAW_DISTANCE` 2.35, `MIN_FOG_DENSITY`
  0.0018, `MAX_FOG_DENSITY` 0.0046, `RETRO_FOG_OPACITY_AT_DRAW_DISTANCE` 2.6) so distant
  tiles and horizon skyline settle into haze rather than terminating sharply.

`groundTone.ts`, `groundGeometry.ts`, `surfacePattern.ts`, `worldMaterials.ts`,
`threeWorld.ts`:

- Brought `OPEN_GROUND` (`0x7c886e`), `SUBURB_GROUND` (`0x81867b`), `CITY_GROUND`
  (`0x7a7b77`), and `LANDUSE_COLORS` (`NEUTRAL_LANDUSE_COLOR = 0x7a886f`) closer
  together, tightened `LANDUSE_TINT_RANGE` (0.055 -> 0.015), toned down surface pattern
  contrast and grass/moss tint variance (`DRY_TINT`, `DAMP_TINT`, `LAWN_HEX`,
  `GROUND_PATTERN.lawn = 0.35`), reduced `normalScale` to 0.35 (0.25 on pitches), and
  blended non-built landuse polygon colors 18% toward local `groundToneFor(builtUp)`.

## 2. Expanded, non-warping, subtly sloped sidewalks

`sidewalks.ts`, `pavements.ts`, `doorPaving.ts`, `roadStyle.ts`:

- Widened sidewalk corridors (`PAVEMENT_WIDTH` 5.8 m, `MAJOR_PAVEMENT_WIDTH` 8.0 m,
  `NARROW_PAVEMENT_WIDTH` 3.2 m, `BEHIND_REACH = 10` m, `FRONTAGE_GAP` 3 -> 4 m) and
  lowered kerb and slope profile (`KERB_HEIGHT = 0.06` m, `BACK_LIP = 0.025` m,
  `SKIRT = 0.08` m, `KERB_STONE_LIP = 0.012` m, `KERB_STONE_BEVEL = 0.015` m,
  `BACK_SINK = 0.05` m).
- Switched pavement slab seams to world-space `vPaveWorld` coordinates matching
  `roadStyle.ts`'s `uSlabs` branch on `vWorldPosition.xz`, removing stretch/warping from
  `alongRate` along curves and junctions, and muted concrete tones (`PAVING_COLOR = 0x7a7872`,
  `KERB_COLOR = 0x8b8983`, `EDGE_COLOR = 0x74746e`, `TACTILE_COLOR = 0x928f88`).
- Added `aPaveBlend` / `uVergeColor` (`0x7d8076`) so sunk back edges blend softly into
  adjacent soil and turf.

## 3. Staged load reveal and post-teleport scheduling

`revealFade.ts`, `threeWorld.ts`, `shaderWarmup.ts`, `terminalVelocityRuntime.tsx`,
`App.tsx`:

- Extended `REVEAL_SECONDS` to 1.2 s and added `skyline` and `pavements` to `revealKindOf`
  so newly built sidewalks and skyline cells dissolve in rather than snapping.
- Moved `staging.groundIn` in `threeWorld.ts` to run after `buildSurfacesInto` once
  ground, parks, water, roads, tunnels, rails, and pitch markings are staged and warmed,
  then staged `street.target` and `buildingsLayer` off-scene through `warmShadersJob` /
  `uploadStagedJob` before adding them with `revealFade.reveal`. Avoided double shader
  warmup on `staging.target.children` when `previewStaging === staging`.
- Deferred `pumpMissingSkyline` until `previewStaging !== null || revision > 0` so the
  initial dark curtain keeps its full budget on primary surfaces before anything is visible,
  scoped `buildSkylineCell`'s `revealFade.prepare` to the single new cell mesh (removing
  an `O(N^2)` traversal over `skylineGroup`), warmed `skylineFadeMaterial` upfront, and
  prepared `revealFade` on the warmup skyline mesh in `shaderWarmup.ts`.
- Deduplicated consecutive identical `onStatus` entries passed to `pushLog` in `App.tsx` so
  500 ms loading progress ticks do not append hundreds of identical rows to
  `DevGameLogPanel`.
- Updated `terminalVelocityRuntime.tsx` so `debugStandInRef` respects `footingAboveGround`
  (place floors and outdoor stoops sit above terrain colliders) and refreshes
  `placeSpotRef` immediately; prioritized `updateStreetDetail` ahead of
  `updateVisibleBuildings` when `!world.streetLayerCoversAnchor()`; and added
  `ThreeWorld.isBuildingLocal()` so slow software-WebGL frames lend extra slice budget to
  missing-street and local-layer rebuilds without penalizing adaptive `renderBudget` or
  inflating background streamed builds.

## Trade-offs and things left undone

- `eslint .` requires `NODE_OPTIONS=--max-old-space-size=4096` in this environment (default
  Node heap runs out of memory across the full repo).
- `pnpm perf:build` (`--runs 1 --quality performance`) was only run mid-branch on flat world
  (`build 1: 12463 ms, 4638 slices`, `street 1.1: 823 ms`); no new `pnpm perf:drive` or
  `pnpm perf:baseline` capture was recorded in this session.
- Full `pnpm test:e2e` beyond `@lean` was not run (requires asking the user first per
  `AGENTS.md`).

## Verification

Verified before documentation edits (`pnpm check` / targeted Playwright) and again in the
final post-edit `pnpm build` and `pnpm test:lean` gate (see session output for exact counts).
