# Add low-cost visual variation to instanced trees

Date: 2026-12-09
Branch: `feat/tree-variation` (open)
Worktree: none (in place)

## Scope

Add more visual variation to trees while keeping rendering performance very fast.

## Instanced tree geometry, posture, and palettes (`src/world/build/geometry/instanceMeshes.ts`)

- Kept the existing 3-draw-call `InstancedMesh` layout (`world:trees:needleleaf`, `world:trees:broadleaf`, `world:trees:trunks`) so `treeProps` in `src/world/props/registerWorldProps.ts`, `treeCrowns.ts`, `pavementOccupancy.ts`, and `TREE_CROWN_SHAPES` stay unchanged with zero extra draw calls.
- Replaced the single `ConeGeometry` conifer crown with a 3-tier stacked low-poly cone geometry (`createConiferCrownGeometry`, 7 radial segments per tier), keeping its base at `y = 0`.
- Replaced the single `SphereGeometry` broadleaf crown with a 4-lobe asymmetric `IcosahedronGeometry(..., 0)` canopy (`createBroadleafCrownGeometry`), so rotating by `tree.yaw` varies the silhouette from every angle.
- Added deterministic per-instance asymmetric XZ/Y crown scaling (`<= tree.radius` in XZ so street-lamp and pavement clearances are preserved) and a subtle organic lean (`+-0.04` rad) applied to both trunk and crown.
- Expanded `NEEDLELEAF_FOLIAGE` (4 stops) and `BROADLEAF_FOLIAGE` (5 stops, including olive-gold and autumn amber) and added per-instance `TRUNK_FOLIAGE_BARK` colors on `world:trees:trunks` (including pale birch bark for mid-high-`tint` broadleaves).

## Verification

- `pnpm typecheck`: clean.
- `pnpm test tests/world/threeWorld.test.ts tests/world/props/registerWorldProps.test.ts tests/world/terrain/`: 19 files, 451 tests passed.
- `pnpm exec eslint src/world/build/geometry/instanceMeshes.ts`: clean (0 issues).
