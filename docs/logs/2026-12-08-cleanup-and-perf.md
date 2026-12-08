# Repo cleanup, chunk splitting, and world-build hotspot pass

Date: 2026-12-08
Branch: `chore/cleanup-and-perf` (open)
Worktree: none (in place)

## Scope

1. Clean up repository clutter and broken/noisy tooling.
2. Optimize bundle splitting and world-build CPU hotspots without changing build output.
3. Fix free camera mode so it does not update the environment and always resets/seeds from the previous camera mode's position.

## Repo and tooling cleanup

- Removed the tracked `package-lock.json` (158.8 KB) and added it to `.gitignore`; the repo is pnpm-only (`pnpm-lock.yaml`).
- Deleted the untracked throwaway `screenshot-1796571779994.png` in the repo root.
- Added `.agents/**` and `.rtk/**` to `globalIgnores` in `eslint.config.mjs`, and set `NODE_OPTIONS=--max-old-space-size=4096` on `lint` in `package.json` because `eslint .` hit Node's 2 GB default heap limit (~2,014 MB) on this codebase.
- Replaced the three `[INEFFECTIVE_DYNAMIC_IMPORT]` calls in `src/game/multiplayer/remoteAvatars.ts` (`gtaVehicleCatalog.ts`, `gtaVehicleModel.ts`, `winnebagoModel.ts`) with static imports since all three are already statically imported into the main chunk.

## Bundle splitting

- Added a `vendor-geo` code-splitting group in `vite.config.ts` for `clipper-lib`, `ngraph.graph`, `ngraph.path`, `ngraph.events`, `@mapbox/vector-tile`, and `pbf`.
- `dist/assets/index-*.js` dropped from 1,305.32 kB (456.26 kB gzip) to 1,188.98 kB (424.63 kB gzip), with `vendor-geo` at 115.72 kB (31.52 kB gzip) and all three ineffective-dynamic-import warnings resolved.

## World-build hotspots

Profiled `pnpm perf:build` with `node --cpu-prof` and optimized four hot paths while keeping every build and street fingerprint bit-for-bit identical (`23063b52`, `93347be0`, `59e88238`, `fbd8952a`):

- `src/world/roads/bridgeRailings.ts` (`sectionedLine`): replaced `off(from, to) <= SECTION_SAG` with `withinSag(from, to, SECTION_SAG)` using squared distance and immediate early exit on the first point exceeding `SECTION_SAG`, avoiding `Math.hypot` and scanning the rest of the span.
- `src/world/terrain/groundCuts.ts` (`copyVertex`, `blendVertex`): replaced `sources.forEach` and `source.getComponent(...)` with indexed `for` loops and direct `source.array` reads for non-normalized attributes.
- `src/world/roads/polygonOps.ts` (`curvesThatCut`): guarded `inside(p0.X, p0.Y)` with a bounding-box check `(minX, minY, maxX, maxY)` so curves outside the rings' box skip the linear edge scan.
- `src/world/roads/bridgeDecks.ts` (`near`): added a squared-distance fast-reject (`offX * offX + offZ * offZ > maxDist * maxDist`) before calling `Math.hypot(offX, offZ)`.

## Free camera environment & pose reset

- Fixed `src/game/terminalVelocityRuntime.tsx`:
  - `runtime.setCameraMode(mode)` now routes through `sceneApi.applyCameraMode(mode)` (`setCamera`) when mounted instead of mutating `control.cameraMode` directly, so switching into `'freecam'` always sets `freecamSeedPendingRef.current = true` and leaving `'freecam'` resets `freecamPositionRef`, `freecamYawRef`, and `freecamPitchRef`.
  - `world.setAnchor` and `groundSpeedRef.current.sample` now always use `active.position` (never `freecamPositionRef`).
  - `updateVisibleBuildings`, `updateStreetDetail`, and maplibre streaming/preloading are skipped while `control.cameraMode === 'freecam'`.

## Trade-offs and things left undone

- Left `Dockerfile`, `fly.toml`, `.dockerignore`, and `GET_UP_BUTTON_ENABLED` in `src/game/terminalVelocityRuntime.tsx` untouched so no deploy or gameplay config is removed without confirmation.
- `src/game/player/blobModel.ts` still references missing `src/assets/models/blobCharacter.glb` (emits one Vite build warning); left intact since `terminalVelocityRuntime.tsx` still calls `loadBlobModel`.

## Verification

```
pnpm lint         # clean (with NODE_OPTIONS=--max-old-space-size=4096)
pnpm typecheck    # clean
pnpm build        # ok (3.99s; index 1,188.98 kB / 424.63 kB gzip, vendor-geo 115.72 kB)
pnpm perf:build   # --runs 1: build 12,963 ms, fingerprint 23063b52 (unchanged); street 93347be0, 59e88238, fbd8952a (unchanged)
pnpm test:lean    # 314/316 Vitest files passed (3704/3711 tests; 4 contention timeouts in App.test.tsx and vegetation.test.ts)
                  # isolated re-run of App.test.tsx + vegetation.test.ts: 157 passed, 0 failed, 1 skipped
playwright @lean  # 9 passed, 1 failed (e2e/tunnels.spec.ts:89 train movement 0 > 0.1 under SwiftShader)
# After freecam fix:
NODE_OPTIONS="--max-old-space-size=4096" pnpm lint  # clean
pnpm typecheck    # clean
vitest freecamFlight.test.ts + App.test.tsx       # 146 passed, 0 failed, 1 skipped
```
