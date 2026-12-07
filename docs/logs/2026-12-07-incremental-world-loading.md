# Incremental two-ring landuse loading and cross-snapshot geometry caching

Date: 2026-12-07
Branch: `feat/incremental-world-loading` (open)
Worktree: none (in place)

## Scope

Implement the first two high-leverage pieces of the incremental world-loading plan:
1. Sort landuse polygons nearest-first around the build anchor and split incremental builds into an inner playable ring (`<= 320 m`, built before commit) and a deferred outer ring (`320 m .. 1,200 m`, streamed into the live scene via `revealFade` during idle frame budget).
2. Add a bounded LRU per-polygon landuse geometry cache (`landuseGeometryCache`, max 900 entries, protected from premature disposal via `sharedGeometries`) so streamed restreams reuse unchanged landuse geometry instead of re-triangulating and re-draping every polygon.

## Key changes

- `src/world/threeWorld.ts`:
  - Added `sharedGeometries` and LRU `landuseGeometryCache` (`getCachedLanduse`, `putCachedLanduse`, `clearLanduseCache`) cleared on `world.dispose()`. `disposeMeshesIn` skips `sharedGeometries`, mirroring `sharedMaterials`.
  - Sorted `nearbyParks` nearest-first around `(anchorX, anchorZ)`.
  - Split `nearbyParks` on incremental builds (`deferOuterParks && effective.surfacePatterns`) at `INNER_PARK_RADIUS = 320 m`: inner polygons build inline before commit, outer polygons build post-commit via `outerParksJob` in `pump()` right before `pumpSkyline`, fading in with `revealFade`. Non-incremental blocking calls (`replace(data)`) still build all parks inline.
  - Cancelled `outerParksJob` in `disposeRoot`, `disposeRootKeepingStreet`, and `dispose()`.
- `tests/world/threeWorld.test.ts`: added unit test covering inner-before-outer incremental commit, post-commit outer streaming, and cached geometry reuse across restreams.

## Verification

```
pnpm perf:build   # Nacka cold 6865ms (baseline 7878ms, -13%), warm build 2 4538ms (baseline 5169ms, -12%),
                  # worst slice 36.3ms (baseline 69.6ms), streamed 1 2737ms (baseline 3325ms, worst 54.3ms vs 111.4ms)
```
