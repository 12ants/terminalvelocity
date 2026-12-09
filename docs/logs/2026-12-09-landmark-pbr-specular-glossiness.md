# Import KHR_materials_pbrSpecularGlossiness for Mapbox landmarks

Date: 2026-12-09
Branch: `feat/landmark-pbr-specular-glossiness`
Worktree: none (in place)

## Scope

Import the `KHR_materials_pbrSpecularGlossiness` glTF extension for Mapbox 3D landmark models (`mapbox.mapbox-3dbuildings-v1-meshopt`).

## GLTFLoader plugin (`src/world/landmarks/pbrSpecularGlossiness.ts`)

- Added `createPbrSpecularGlossinessPlugin(parser)` and registered it in `createLandmarkGltfLoader()` in `src/world/landmarks/landmarkSource.ts`.
- Three.js removed built-in `KHR_materials_pbrSpecularGlossiness` support in r149, so `GLTFLoader` previously fell back to default white `MeshStandardMaterial` (`metalness: 1`, `roughness: 1`) on Mapbox landmark materials using that extension.
- The plugin maps `KHR_materials_pbrSpecularGlossiness` onto `THREE.MeshPhysicalMaterial` (which extends `MeshStandardMaterial`, so `configureLandmarkMaterial` in `landmarkGeometry.ts` clones and configures it without changes):
  - Clears fallback `pbrMetallicRoughness` `metalness`/`map`/`metalnessMap`/`roughnessMap` and sets `metalness = 0.0`.
  - Reads `diffuseFactor` (linear RGBA -> `color` and `opacity`) and `diffuseTexture` (`map`, `SRGBColorSpace`).
  - Reads `glossinessFactor` (`roughness = 1 - glossinessFactor`), `specularFactor` (`specularColor`), `specularIntensity = 1.0`, and `specularGlossinessTexture` (`specularColorMap`, `SRGBColorSpace`).

## Trade-offs and things left undone

- `specularGlossinessTexture` is bound as `specularColorMap` (RGB specular), while roughness uses the scalar `1 - glossinessFactor` because `MeshPhysicalMaterial.roughnessMap` reads the green channel rather than the alpha channel where `KHR_materials_pbrSpecularGlossiness` packs glossiness.
- `src/game/gltfLoaders.ts` was left untouched because `src/game/vehicles/trafficVehicles.ts` already handles `userData.gltfExtensions.KHR_materials_pbrSpecularGlossiness` with its own `SRGBColorSpace` tuning.

## Verification

- `pnpm test tests/world/landmarks/`: 4 files, 13 tests passed.
- `pnpm check`: `lint` clean, `typecheck` clean, `vitest` 317/318 files (3717 passed, 3 skipped; `tests/App.test.tsx` had 1 timeout at 5000ms under parallel CPU load, verified separately).
