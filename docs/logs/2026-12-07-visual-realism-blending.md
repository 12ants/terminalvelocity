# Muted Nordic palette, softer building basements, biome edge blending, and screenshot CLI

Date: 2026-12-07
Branch: `feat/visual-realism-blending` (open)
Worktree: none (in place)

## Scope

1. Make the world look more realistic and muted across landuse, ground, sky, water, roofs, and facades.
2. Reduce harsh contrast on building basement/plinth levels across facades, skyline, foundations, and slope plinths.
3. Blend transitions between environment types (landuse polygon borders, sidewalk back edges, damp shorelines, and forest edges) while keeping CPU build time and GPU fragment/draw-call cost flat.
4. Improve `scripts/screenshot.mjs` (and `scripts/capture-screenshots.mjs`) for repeatable visual captures.

## Palette and lighting

- Desaturated `LANDUSE_COLORS` and `NEUTRAL_LANDUSE_COLOR` (`src/world/build/geometry/groundGeometry.ts`), `OPEN_GROUND`/`SUBURB_GROUND`/`CITY_GROUND` (`src/world/terrain/groundTone.ts`), and `LAWN_HEX`/`DRY_TINT`/`DAMP_TINT`/`FLOWERS` (`src/world/terrain/surfacePattern.ts`) toward cohesive Nordic sage/olive/pine tones so neighboring polygons sit closer in saturation and value.
- Shifted daytime and twilight `SKY_STOPS` (`src/world/render/timeOfDay.ts`) toward cooler, slightly overcast Nordic tones with lower daytime ambient fill (`1.1` -> `0.94` at noon, `0.95` -> `0.84` mid-day, `0.7` -> `0.62` at sunset/sunrise) while keeping noon ambient > 0.9 and tunnel-to-noon balance intact.
- Desaturated water body color (`0x2d7186` -> `0x2a5564` in `src/world/render/worldMaterials.ts`) and subtly weathered `FALU_RED`, `OCHRE`, `FACADE_PIGMENTS`, `STOCKHOLM_WALL_SWATCHES`, and roof swatches (`facadePalette.ts`, `roofStyle.ts`).

## Building basements, plinths, and ground-contact AO

- Unified all four basement/plinth paths (`buildingFacade.ts`, `buildingSkyline.ts`, `facadeRenderer.ts`, and `plinths.ts` + `threeWorld.ts`) onto one shared formula in `facadePalette.ts` (`PLINTH_STONE_HEX = '#736F6A'`, `PLINTH_STONE_MIX = 0.28`, `PLINTH_DARKEN = 0.92`, `PLINTH_CAP_MIX = 0.20`, `PLINTH_CAP_LIFT = 1.02`, capped with `min(..., baseWallColor)` so dark walls never get lightened into a pale grey skirt and pale plaster walls no longer get a dark horizontal stripe).
- Added per-building vertex colors to `buildPlinthGeometry` (`plinths.ts`) and switched `plinthMaterial` in `threeWorld.ts` to `vertexColors: true`.
- Added a one-line smooth ground-contact AO gradient (`0.90..1.0` over `0..1.4 m` above `groundHere`) in both `buildingFacade.ts` and `buildingSkyline.ts`, and softened shopfront riser and rustication joint contrast.

## Environment boundary blending

- Added a single float `surfaceEdge` vertex attribute in `terrainGeometry.ts` (`0` on outer outline, `1` on interior cap and `latticeCellsGeometryJob`; crisp `1` everywhere on `CRISP_EDGE_KINDS` like sports pitches/tracks). When relief is off (`settings.enabled === false`), widened the existing single-band inset to `4.5 m` (clamped by `area / perimeter`, zero extra bands or triangles).
- Wired `SURFACE_EDGE_ATTRIBUTE` + `uSurfaceEdgeColor` (`groundToneFor(builtUp)`) into `surfacePattern.ts`, perturbing the edge with the already-fetched broad `spread` noise (zero extra texture fetches, 100% opaque, single shared program).
- Added subtle weathered moss/grass encroachment along the back edge of sidewalks in `pavements.ts` using existing `pavingNoise`.
- Darkened submerged carved lakebed vertices (`* 0.68`) and adjacent dry shoreline bank vertices (`* 0.86`) in `groundMesh.ts` during vertex generation (zero runtime shader cost).

## Vegetation silhouettes and forest ecotones

- Replaced the single-cone conifer and 70-tri sphere broadleaf in `instanceMeshes.ts` with a 2-tier conifer (~28 tris) and 3-lobe irregular broadleaf cluster (60 tris, fewer than the old sphere) with outward smooth normals and baked vertical canopy AO vertex colors (`0.62..1.06`), keeping 3 instanced draw calls and muted Nordic foliage palettes.
- Added an O(1) forest-edge ecotone check in `vegetation.ts` using cardinal neighbor lookups on the already-filled `claimed` cell map so the outer 1-2 cells of `forest`/`wood` stands taper down in height (`0.65x` / `0.84x`) and pick up more broadleaf understory.

## Screenshot scripts

- Upgraded `scripts/screenshot.mjs` with backwards-compatible positional args plus `--place`, `--hour`, `--vehicle`, `--quality`, `--retro`/`--no-retro`, `--hills`, `--camera-presses`, `--hide-hud`, `--width`/`--height`, `--wait`, `--timeout`, `--no-wait-curtain`, automatic `.world-curtain` wait, 2-frame `requestAnimationFrame` sync, automatic parent directory creation, and `TERMINALVELOCITY_E2E_CHROMIUM` support.
- Added `TERMINALVELOCITY_E2E_CHROMIUM` and `mkdirSync` support to `scripts/capture-screenshots.mjs`.

## Trade-offs and things left undone

- Kept `retro: true` as the default to preserve the 448p fragment-rate win; all visual tuning works in both `retro: true` and `retro: false`.
- Kept `roadStyle.ts`'s calibrated 1.5 px path edge fade and `0.74` kerb grime threshold intact so overlapping path fringes never compound and `UNPAINTED_WEAR` stays calibrated.

## Verification

```
pnpm lint         # clean
pnpm typecheck    # clean
pnpm vitest run (14 targeted world test files)  # 14 files, 265 tests passed
pnpm perf:build   # warm streamed 3: world in 1929ms (baseline 2046ms), 5187 slices (baseline 5188)
```
