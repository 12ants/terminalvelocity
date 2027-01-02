# Illustrated look, enriched ground/landuse, and six new retro ads

Date: 2026-12-28
Branch: `feat/illustrated-look` (open)
Worktree: none (in place)

## Scope

1. Add visual styling closer to the faceted low-poly Stockholm concept art: an Illustrated colour grade, optional subtle ink outlines, and crisp flat shading on characters, wildlife and trees.
2. Enrich ground and landuse colours and surface patterns so parks, woods, gravel and urban yards read apart cleanly instead of washing into one grey-putty sheet.
3. Add six new retro pop-art roadside billboard posters and pack them into `src/assets/ads/atlas.ktx2`.

## Illustrated colour grade and ink outlines

- `src/world/render/colorGrade.ts`: added `'illustrated'` to `ColorGradeName` / `COLOR_GRADES` (warm highlight tint `[1.05, 1.01, 0.93]`, cool slate shadow tint `[0.93, 0.97, 1.07]`, `saturation: 1.1`, `contrast: 1.08`, `exposure: 1.03`), and added `outlines` / `outlinesStrength` (`0..3`, default off so existing defaults and tests stay unchanged).
- `src/world/render/postEffects.ts`: added a four-tap Roberts-cross edge check (`inkEdge`) inside `COMPOSITE_FRAGMENT` over compressed linear colour (`inkTone`), blending charcoal-slate ink (`vec3(0.015, 0.019, 0.028)`) at up to `0.34 * uOutlines` (clamped at `0.78`). Running it inside the existing composite pass avoids a second render target or extra geometry pass.
- `src/ui/components/LookOptions.tsx` and `src/ui/settingInfo.ts`: exposed `Illustrated` in the Color grade selector and an `Outlines` strength slider with its info entry.

## Faceted low-poly shading on trees, enemies and wildlife

- `src/world/build/geometry/treeMeshes.ts`: set `flatShading: true` on `crown`, `trunk`, `undergrowth`, `far` and `farFading` materials.
- `src/game/combat/nightModels.ts` and `src/game/wildlife/wildlifeLayer.ts`: set `flatShading: true` on the batched enemy and wildlife `MeshStandardMaterial`s so faceted planes catch light cleanly with zero extra draw calls.

## Enriched ground and landuse

- `src/world/mutedPalette.ts`: eased `GROUND_MUTING` from `{ grey: 0.26, putty: 0.18 }` to `{ grey: 0.18, putty: 0.10 }` and `FOLIAGE_MUTING` from `{ grey: 0.34, putty: 0.12 }` to `{ grey: 0.22, putty: 0.08 }`, keeping saturation well under the 80% muting invariant while letting Nordic greens and warm stone read through.
- `src/world/build/geometry/groundGeometry.ts`: widened tonal separation in `LANDUSE_COLORS` across parks, woods, gravel/playgrounds, and urban blocks, and raised `LANDUSE_TINT_RANGE` from `0.015` to `0.025`.
- `src/world/terrain/groundTone.ts`: reduced `BUILT_LANDUSE_GREYING` from `0.7` to `0.55` so commercial, retail and residential yards keep more of their distinct tone.
- `src/world/terrain/surfacePattern.ts`: raised patch, damp and clump amplitudes across `MOWN`, `ROUGH`, `LONG_GRASS`, `BUSHES`, `FOREST_FLOOR`, `WET`, `SAND`, `PLAY_SAND`, `ROCK`, `WORN`, `BUILT`, `WASTE` and `PITCH`.

## Six new retro billboard posters

- Added `sleepno.jpg`, `syncco.jpg`, `screamo.jpg`, `walkmax.jpg`, `parkbot.jpg` and `fikazine.jpg` (`384x512`) under `src/assets/ads/`.
- Updated `src/world/props/adPosters.ts` (`AD_POSTERS` now 14 entries, `AD_ATLAS_ROWS = 4`), `scripts/compress-textures.mjs`, and `tests/world/props/noSigns.test.ts`, and repacked `src/assets/ads/atlas.ktx2` (`1600x2112` ETC1S with 12 mip slices, 720,360 bytes).

## Trade-offs and things left undone

- `outlines` defaults to `false` and `grade` defaults to `'neutral'` so existing defaults, screenshots and performance baselines are untouched until the player toggles them in Settings > Look.
- Two slots in the `4 x 4` poster atlas remain unused until two more posters are added.

## Verification

```
pnpm check                             # lint clean, typecheck clean, 485 test files, 5332 passed, 3 skipped
pnpm exec playwright test --grep @lean # 13 passed (8.2m)
```

## Follow-ups

- Implement the three developed daytime/boss enemies (`office_rat`, `power_walker`, `man_baby`) in `src/game/combat/`.
- Fill the remaining two slots of the `4 x 4` poster atlas when image-gen quota resets.
