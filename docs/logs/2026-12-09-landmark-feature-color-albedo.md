# Mapbox landmarks with feature colors no longer render black (Hötorgsskraporna)

Date: 2026-12-09
Branch: `claude/landmark-feature-albedo-17967918823032` (open)
Worktree: none (in place)

## Scope

Some Mapbox 3D landmark models render as solid black, Hötorgsskraporna for one.

## Cause, found in the real tile

The Hötorget tile (z14 9014/4817, fetched through the production proxy) uses no
`KHR_materials_pbrSpecularGlossiness`, so neither the plugin nor the all-zero-color guard
merged earlier today (`fix/mapbox-black-texture`) touches it. Its meshes carry
`_FEATURE_ID_RGBA4444` with non-zero colors, and plain metallic-roughness materials whose
values are placeholders: the five towers' facade material is `baseColorFactor` `[0,0,0]`
with no `metallicFactor`, so the glTF default of 1.

Mapbox GL JS (3.36, `convertPrimitive` / `setFeatureData` and the model shader) does not
combine those: when a mesh has feature data the albedo is `mix(material, featureColor, 1)`,
the feature color alone, and roughness and metalness come from the layer's part style
(roughness default 1, metallic only for window parts). Three.js multiplies vertex colors
into `material.color`, so black times anything stayed black, and a metalness of 1 with no
`scene.environment` has no diffuse left either.

## Changes (`src/world/landmarks/landmarkGeometry.ts`)

- `configureLandmarkMaterial`: when feature colors were decoded, the clone gets a white
  color, metalness 0 and roughness 1, so the vertex color is the albedo as in Mapbox.
  Metalness is 0 rather than Mapbox's 1 for windows because Mapbox's shader adds a
  constant ambient reflection that a metal here, with no environment map, would not get.
  Materials without feature colors are left alone, so the spec-gloss plugin's capped
  metalness from the earlier fix still applies to them.
- `decodeFeatureIdRgba4444` reads the word by value (`Math.round(getX(i))`), not as the
  float's bit pattern. The meshopt tiles store it in a FLOAT accessor whose value is the
  integer, as Mapbox's `setFeatureData` reads it. The bit reading only agreed by luck: a
  float's low 16 bits equal the integer's while it lies in [2^23, 2^24), which is part ids
  128-255, and Stockholm's tiles use 145-150. A tile with a lower id would have decoded to
  noise.

## Trade-offs and things left undone

- The RGBA4444 alpha nibble (Mapbox's ambient occlusion, applied only to LOD meshes) and
  the part id (styling, window metalness, emissive lamps) are still ignored.
- `_FEATURE_RGBA4444`, the other attribute name Mapbox reads (with swapped halves when
  not meshopt-compressed), is not handled; no Stockholm tile seen uses it.
- The earlier guard that skips all-black feature colors stays. With Mapbox semantics a
  zero color would be a black albedo, but it guards textured meshes whose word is part id
  only, and it does not affect this tile.

## Verification

Rendered the real tile through `loadLandmarkTile` in headless Chromium (Vite dev server,
the proxy route fulfilled from the downloaded GLB, hemisphere plus directional light):
on `main` the five towers and their podium are solid black; with this change they show
the blue curtain-wall grid, grey mullions and grey roofs. The neighbouring textured
buildings look the same in both.

- `pnpm vitest run tests/world/landmarks/`: 4 files, 17 tests passed (decode-by-value
  test rewritten to the real encoding, new test for the black metallic placeholder).
- `pnpm check`: lint and typecheck clean, Vitest 318 files, 3725 passed, 3 skipped.
- `pnpm test:lean`: 10 @lean Playwright specs passed (9.1 min).

## Follow-ups

- Part-id styling (window metalness with a proper environment, lamp emission at night)
  if landmarks should match Mapbox's look more closely.
