# Faster building rendering, eager skyline fill, and lower facade LOD

Date: 2026-12-01
Branch: `fix/fast-buildings-facade-lod` (merged to `main`)
Worktree: none (in place)

## Scope

1. Fix the gap when entering a new area where physics collision boxes are active/drawn before visible buildings appear.
2. Render buildings faster and prevent near-tier building rebuilds from starving while moving.
3. Reduce overall facade LOD across presets, near-tier reach, 3D secondary details, and the facade fragment shader.

## 1. Eager missing-skyline fill ahead of surfaces and street builds (`threeWorld.ts`)

When a streamed snapshot arrives, `buildingLayer.setWorld` activates static collision boxes within 140 m immediately, while `threeWorld.replace` queued or started `rebuildAllJob` (2.5-5 s of surfaces) and then chained `rebuildStreetJob` (1-3 s). Because `pumpSkyline` only ran when the scheduler was completely idle (`!busy`), newly entered areas had zero skyline meshes for 4-8 s while their collision boxes were already live.

- `planSkyline` now reads `latestSkylineData()` (`queuedData ?? currentData`) and splits skyline work into `missingSkylineQueue` (visible cells with no mesh in `skylineMeshes` yet, nearest-first) and `skylineQueue` (stale or hidden-behind-near cells).
- While a streamed snapshot is queued or building surfaces, `planSkyline` keeps existing committed skyline cells behind the player within `keepSq` instead of disposing them early.
- `pump` runs `pumpMissingSkyline` before advancing the main scheduler job, capped to `min(MISSING_SKYLINE_BUDGET_MS = 3, remaining * 0.5)` ms, and always builds at least one cell when a missing cell lies within `COLLIDER_PRIORITY_RADIUS` (200 m, covering `buildingLayer`'s 140 m activation radius plus margin).
- `rebuildAllJob` yields once after swapping in the new world before starting `rebuildStreetJob`, letting the next pump fill any missing skyline cells around the player first.
- All seven per-snapshot and per-terrain caches (`buildingMetrics`, `skylineCells`, `buildingLooks`, `buildingTerrainIndex`, `footprintGrounds`, `facadeRecords`, `skylineRecords`) are now `WeakMap`-backed so eagerly building skyline cells from `queuedData` never thrashes caches used by the in-flight `currentData` build.

## 2. Non-starving near-tier rebuilds and shared roof/plinth materials (`threeWorld.ts`)

- `updateVisibleBuildings` previously cancelled and discarded any in-flight `rebuildBuildingsJob` whenever `near.key` changed on a 250 ms visibility check. Tracking `pendingNearCells` now lets an incremental near-tier build finish and commit whenever its cells overlap the current near tier (still replacing immediately on `forceRebuild` or a far teleport).
- `computeNearTier` caps hysteresis to `min(NEAR_RELEASE_MARGIN, round(nearBuildingDistance * 0.25))` so a reduced render budget (pulling `nearBuildingDistance` down to 75%) still releases outer cells cleanly under the tightened near-tier radius.
- Near-tier roofs previously allocated a fresh `withLodFade(new THREE.MeshStandardMaterial(...))` per building on every visibility rebuild, and `disposeMeshesIn` also inadvertently disposed the world-lifetime `nearSkylineMaterial`. Roof materials are now cached in `roofMaterials` keyed by `(pitched/flat, color, quantized 0.05 roughness)`, `plinthMaterial` is shared once, and `sharedMaterials` skips world-lifetime materials in `disposeMeshesIn` (disposed once in `clear()` / `dispose()`).
- Lowered `MAX_VISIBLE_BUILDINGS` from `1_500` to `600`.

## 3. Reduced facade LOD (`renderOptions.ts`, `buildingFacade.ts`, `facadeRenderer.ts`)

- Tightened `FACADE_DISTANCE_SHARE` from `{ near: 0.3, medium: 0.5, far: 0.75 }` to `{ near: 0.2, medium: 0.32, far: 0.5 }`.
- Lowered `RENDER_QUALITY.*.facadeInstances` from `1_400 / 6_000 / 10_000` to `900 / 3_500 / 6_000`.
- Updated `QUALITY_PRESETS.performance` to `facadeDistance: 'near'` (~70 m + cell overhang) and `distantBuildings: 'simple'` (skipping per-building `buildFacadeRecord` across the skyline for ~5x faster skyline cell builds while keeping per-building wall/roof colours, pitched roofs, and lit windows). Bumped `RENDER_OPTIONS_REVISION` from `3` to `4` to migrate older Performance defaults once while keeping custom choices and Balanced/High unchanged.
- Added a 55 m distance LOD (`FACADE_DETAIL_LOD_DIST = 55.0`) in `FACADE_FRAGMENT_SHADER` (`buildingFacade.ts`) so mid-range facades skip cladding, rustication, corner quoins/boards, pilasters, floor belt courses, dentils, window surrounds/lintels/pediments/keystones/sills/glazing bars/French railings, shopfront stocked shelves/lettering/arches, and door panel joinery/fanlights/lamps. Also gated the lit-window `uNoise` fetch behind `lit > 0.5` so unlit window fragments no longer sample noise.
- Reduced `MAX_AWNINGS` from `96` to `48` and added `detailAnchor` (`FACADE_DETAIL_RADIUS = 160` m) in `facadeRenderer.ts` so 3D awnings, doorsteps, canopies, and balconies only emit for buildings near the player on tiers with `facadeDetails` enabled.

## Trade-offs and things left undone

- Under Performance's new `distantBuildings: 'simple'` default, buildings beyond the near tier (~70 m + cell overhang) use the generic window grid instead of each building's solved facade grid; Balanced and High keep `'matched'`, and Performance users can still switch Distant buildings back to Matched in Settings > Graphics.
- `tests/tooling/leanTestSuite.test.ts` has 2 pre-existing failures on `main` (`package.json` scripts use `npm run` instead of `pnpm run`); left untouched as out of scope.
- Hardware GPU frame-time capture of the new facade shader LOD was not run (all measurements are Node and SwiftShader).

## Verification

```
NODE_OPTIONS=--max-old-space-size=4096 pnpm lint   # clean
pnpm typecheck                                     # clean
pnpm test                                          # 278/279 files passed, 3339 passed, 3 skipped (2 pre-existing failures in tests/tooling/leanTestSuite.test.ts)
pnpm exec playwright test --grep @lean             # 9 passed (7.2m)
```

`pnpm perf:build` (Nacka, 3 runs, flat ground):
- Before: build 6845 / 4490 / 3865 ms (worst slice 89.2 / 58.1 / 89.5 ms), 53 near buildings, skyline 141 / 127 / 84 ms over 30-33 pumps after build finish, streamed world in 2883 / 2031 / 1824 ms.
- After: build 5558 / 3647 / 3375 ms (worst slice 59.3 / 32.3 / 36.2 ms), 10 near buildings, **skyline 0 ms over 0 pumps** after build finish (all skyline cells already standing before swap), streamed world in 2300 / 1803 / 1767 ms.

`pnpm perf:stream -- --speed 60 --offline`:
- 13/13 restreams hit cache, 0% of frames past snapshot data reach, median frame 18.7 ms (p95 35.7 ms).

## Follow-ups

- Hardware GPU capture comparing the 55 m facade shader LOD against full ornament at all distances.
- Consider fixing the pre-existing `npm run` vs `pnpm run` mismatch in `package.json` tested by `tests/tooling/leanTestSuite.test.ts` in a separate chore commit.
