# Improve swimming pool rendering

Date: 2026-12-09
Branch: `feat/tree-variation` (open)
Worktree: none (in place)

## Scope

Improve how swimming pools are rendered.

## Swimming pool landuse color and 3D geometry (`src/world/build/geometry/groundGeometry.ts`, `src/world/props/osmProps.ts`, `src/world/threeWorld.ts`)

- Added `swimming_pool: 0x3b9ab2` to `LANDUSE_COLORS` in `groundGeometry.ts` so mapped `swimming_pool` polygons no longer fall back to green grass (`NEUTRAL_LANDUSE_COLOR`).
- Added `createSwimmingPoolGroup` in `osmProps.ts` and wired it into `threeWorld.ts` to render merged meshes (at most 4 draw calls total) for `swimming_pool` polygons and POI pools: stone coping border, glossy turquoise water surface, floating swim-lane dividers on larger lap pools (`>= 14m x 6m`), and chrome ladder handrails.

## Verification

- `pnpm exec eslint` on modified files: clean.
- `pnpm typecheck`: clean.
- `pnpm test tests/world/props/osmProps.test.ts`: 1 file, 5 tests passed.
