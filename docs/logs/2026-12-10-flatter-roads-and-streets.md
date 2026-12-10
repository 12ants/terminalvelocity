# Flatten roads and streets further in elevation grading

Date: 2026-12-10
Branch: `feat/flatten-roads` (open)
Worktree: none (in place)

## Scope

Make roads and streets flatter both across their width (cross-fall) and along their length (longitudinal waves and terrain bumps) while keeping hills away from roads intact.

## Stronger grading in `src/world/terrain/roadGrading.ts`

- **Wider flat apron and blend shoulder**:
  - `FLAT_CELLS`: `0.75` -> `1.1` (a square grid cell's diagonal is `sqrt(2)` cells, so `0.75` left far corners of road-carrying triangles in the blend falloff zone and tilted streets sideways; `1.1` keeps road-touching triangles and adjacent sidewalks level).
  - `BLEND_CELLS`: `1.25` -> `1.6`, `MIN_WIDTH`: `5` -> `6` m.
  - `FLAT_MAX_SHIFT`: `8` -> `12` m, and tier blend `maxShift`: `6 / 5 / 4` -> `8 / 7 / 6` m, so steep hillsides on 16 m / 32 m grids do not clamp the flat core early while cliffs beside a street remain capped.
- **Sharper separation between parallel streets on hillsides**:
  - `NEAREST_POWER`: `4` -> `6`, `NEAREST_SOFTEN`: `0.25` -> `0.2`, reducing cross-fall on parallel streets a block apart on a 20% hillside.
- **Flatter longitudinal profiles**:
  - Tier smoothing windows raised from `{6 cells / 80 m, 4 cells / 36 m, 3 cells / 12 m}` to `{8 cells / 120 m, 6 cells / 64 m, 5 cells / 32 m}`.
  - Upgraded `resampleStreet` from 2 box passes (tent filter) to 3 box passes (C1-smooth quadratic B-spline kernel, scaled by `1 / sqrt(3)`), eliminating slope creases at window edges and strongly attenuating short- and medium-wavelength terrain noise.
  - Raised `PASSES_PER_TIER` from `2` to `3` so crossing streets settle more cleanly into shared junction grades.

## Trade-offs and things left undone

- `PASSES_PER_TIER = 3` adds one extra sliced grading pass per tier during elevation load; grading remains sliced via `gradeElevationUnderRoadsJob` and `runSliced` (8 ms slices).
- Visual shading camber (`ROAD_CAMBER = 0.06` in `src/world/roads/roadStyle.ts`) is left unchanged so asphalt still catches directional light rather than shading as flat paper.

## Verification

- `pnpm lint`: passed.
- `pnpm typecheck`: passed.
- `pnpm test` (2 shards, `NODE_OPTIONS=--max-old-space-size=4096`): 321 of 321 files passed, 3,745 passed, 3 skipped.
- `pnpm build`: passed (434 modules, 3.34s).
- `pnpm exec playwright test --grep @lean` (shards 1/4, 2/4, 3/4; shard 4/4 has 0 tests): 8 spec files, 10 passed, 0 failed.
