# Make lights, trees and props sparser and spawn them in like near buildings

Date: 2026-12-10
Branch: `perf/spawn-props-trees-lights` (open)
Worktree: none (in place)

## Scope

Improve game performance by making street lights, trees, and props less common, and having them spawn in around the player the same way near buildings do.

## Sparser lights, trees and street props

Reduced density and per-tier instance caps across the street-detail generators so fewer instances are placed, built, and drawn into the main and shadow passes:

- **Street lights**: widened `STREET_LAMP_SPACING` from 30m to 55m (`src/world/props/streetLights.ts`, keeping generator default `LAMP_SPACING = 45`), lowered `RENDER_QUALITY.*.streetLightInstances` from `300 / 630 / 975` to `160 / 320 / 500` (`src/world/render/renderOptions.ts`), and halved `MAX_TRAFFIC_SIGNALS` (160 -> 80) and `MAX_CROSSING_SIGNALS` (80 -> 40) in `src/world/threeWorld.ts`.
- **Trees**: lowered `TREE_DENSITY_FACTOR` from `0.65` to `0.38` (`src/world/terrain/vegetation.ts`) and lowered `RENDER_QUALITY.*.treeInstances` from `1600 / 6000 / 9000` to `700 / 2000 / 3500` (`src/world/render/renderOptions.ts`).
- **Street props**: lowered `MAX_GENERATED_FURNITURE` (180 -> 90) and widened `FURNITURE_SPACING` (90 -> 150) in `src/world/props/streetFurniture.ts`; widened `MAILBOX_SPACING` (470 -> 700), `BUS_STOP_SPACING` (320 -> 480), `CAR_ROW_SPACING` (11.2 -> 16), and `NO_SIGN_SPACING` (22 -> 42); lowered `MAX_PARKED_CARS` (96 -> 48), `MAX_MAILBOXES` (64 -> 32), `MAX_BUS_STOPS` (48 -> 24), `MAX_NO_SIGNS` (40 -> 20), and `MAX_NEON_SIGNS` (400 -> 180).

## Building-like spawn-in (`propLodFade` and tighter `propBuildRadius`)

Near buildings spawn within `effective.nearBuildingDistance` and dissolve smoothly across `LOD_FADE_BAND` (24m) via an ordered Bayer dither (`src/world/render/lodFade.ts`). Previously, street lights and props were built out to `effective.buildingDistance` (400-650m) with no distance fade, and trees were built across the full skyline + drift radius (up to 1520m) into one shadow-casting `InstancedMesh`.

- Added `applyLodFade(root, uniforms)` in `src/world/render/lodFade.ts` (with `WeakSet` deduplication and fallback injection for custom `ShaderMaterial`s such as lamp halos, neon signs, and no-signs).
- Added `propLodFade` in `src/world/threeWorld.ts`, synced to the live player anchor `(anchorX, anchorZ)` at `effective.nearBuildingDistance` on every `setAnchor`, `setRenderOptions`, and `setRenderBudgetScale`.
- Scoped lights, trees, and props in `buildStreetInto` (plus the baked lamp light map rect) to `propBuildRadius = min(buildingDistance, max(nearBuildingDistance + buildingDistance * STREET_REBUILD_FRACTION, lead + nearBuildingDistance + LOD_FADE_BAND))`, so everything inside the player's fade ring is built before it enters the dither band while distant blocks are skipped.
- Applied `applyLodFade(..., propLodFade)` to every spawned light, tree, and street prop group, and tightened `scatterTrees`'s snapshot focus radius from `skylineDistance + ANCHOR_DRIFT` to `buildingDistance + ANCHOR_DRIFT`.

## Benchmark (`pnpm perf:build`, Nacka warm run 3)

- Built objects: 92 -> 23 (-75%)
- `street 3.1`: 473ms -> 186ms (-61%), worst slice 53.0ms -> 14.8ms (-72%), 355 -> 116 lamps, 401 -> 131 trees
- `street 3.2`: 250ms -> 121ms (-52%), worst slice 21.9ms -> 8.2ms (-63%), 293 -> 82 lamps, 492 -> 217 trees
- `street 3.3`: 169ms -> 121ms (-28%), worst slice 13.8ms -> 4.2ms (-70%), 240 -> 57 lamps, 498 -> 150 trees

## Trade-offs and things left undone

- Sidewalks, railings, and bridge piers keep `effective.buildingDistance` reach so roads keep continuous kerbs and bridge supports at a distance.
- Trees no longer appear past `nearBuildingDistance`; if distant forest silhouettes are wanted later, they should use a non-shadow-casting merged skyline-style batch rather than per-tree shadow casters.

## Verification

```
pnpm run lint                                            # clean
pnpm run typecheck                                       # clean
pnpm exec vitest run --shard=1/2 && --shard=2/2          # 325 files, 3785 passed, 3 skipped
pnpm build                                               # ok (3.01s)
pnpm exec playwright test --grep @lean                   # 10 passed (8 spec files)
pnpm perf:build                                          # street builds 28-61% faster
```

## Follow-ups

- Consider a cheap distant-tree canopy layer if hills look bare beyond `nearBuildingDistance` on non-retro wide view distances.
