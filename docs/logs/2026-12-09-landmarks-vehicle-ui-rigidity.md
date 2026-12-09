# Fix black Mapbox landmark textures, show vehicle titles on enter prompts, and harden vehicle-player collisions

Date: 2026-12-09
Branch: `fix/mapbox-black-texture` (merged to `main`)
Worktree: none (in place)

## Scope

1. Fix Mapbox 3D landmark models rendering with black textures/materials when using `KHR_materials_pbrSpecularGlossiness`.
2. Show specific vehicle titles on the in-game enter prompt and floating button (e.g. `ENTER PEUGEOT 504`).
3. Make vehicle hitboxes rigid against on-foot players (pill, ball, and blob).

## Mapbox landmark `KHR_materials_pbrSpecularGlossiness` and vertex colors

- In `src/world/landmarks/pbrSpecularGlossiness.ts`, `createPbrSpecularGlossinessPlugin` previously used `getMaterialType` + `extendMaterialParams`, which raced with `GLTFLoader`'s async `parser.assignTexture` calls for fallback `pbrMetallicRoughness` maps. Switched the plugin to `loadMaterial(materialIndex)` so `pbrMetallicRoughness` is bypassed completely when `KHR_materials_pbrSpecularGlossiness` is present.
- Converted dark-diffuse / bright-specular `KHR_materials_pbrSpecularGlossiness` materials (where `diffuseTexture` is absent and `diffuseFactor` has luminance below `0.04`) into metallic PBR using Khronos `solveMetallic`, capped at `0.7` metalness because Terminal Velocity has no `scene.environment` `envMap` (a `1.0` metalness material zeroes out `diffuseColor` and renders black on non-sun-facing surfaces). When `specularGlossinessTexture` is present on such a material without `diffuseTexture`, it is bound to `map` as well as `specularColorMap`.
- In `src/world/landmarks/landmarkGeometry.ts`, `transformLandmarkGeometry` now skips attaching the decoded `color` attribute and enabling `vertexColors` when `_feature_id_rgba4444` decodes to all-zero RGB (part-ID-only attributes), which otherwise multiplied textures by `(0, 0, 0)`.

## Vehicle titles on enter prompts

- Added `trafficModelLabel` in `src/game/vehicles/trafficVehicles.ts` and `gtaVehicleDisplayLabel` in `src/game/vehicles/gtaVehicles.ts` so ambient traffic vehicles resolve their model label (e.g. `Peugeot 504`) instead of the generic `Car` category label.
- Updated `src/game/terminalVelocityRuntime.tsx` so both `E · ENTER ...` and the floating `enterTarget.label` display `ENTER <VEHICLE TITLE>` (and `ENTER CAR` for the player's own car).

## Rigid vehicle hitboxes against players

- Added `CATEGORY_CAR | CATEGORY_BUS` to `WALKER_SOLIDS` and passed `CATEGORY_CAR` as `movingSolids` to `resolveCharacterMovement` for the pill, ball, and blob in `src/game/terminalVelocityRuntime.tsx`, so on-foot movement stops at vehicle colliders instead of walking inside them.
- Added optional `movingSolids = 0` to `resolveCharacterSupport` in `src/physics/characterController.ts` and passed `CATEGORY_CAR` in `footingAboveGround` so players can stand on vehicle hoods and roofs.

## Verification

- `pnpm run lint` and `pnpm run typecheck`: clean.
- `pnpm test`: 316 of 318 files passed in the full parallel run (3721 passed, 3 skipped; 3 timing/CPU-load flakes in `tests/App.test.tsx` and `tests/world/worldPipelineScale.test.ts`), and re-running `pnpm test tests/App.test.tsx tests/world/worldPipelineScale.test.ts` passed (2 files, 145 passed, 1 skipped).
- Targeted suites (`tests/world/landmarks/`, `tests/physics/characterController.test.ts`, `tests/game/vehicles/trafficVehicles.test.ts`): 6 files, 61 tests passed.
