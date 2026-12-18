# Repository cleanup: stale config, dead exports, one wrapAngle, docs links

Date: 2026-12-18
Branch: `claude/gifted-thompson-9nll8o` (open)
Worktree: none (in place)

## Scope

"Clean this project", narrowed with the requester to four things:

1. Stale config and docs.
2. Dead code and unused dependencies.
3. Docs consolidation.
4. A no-behaviour-change tidy of the largest files.

The checkout was fresh (no `dist/`, `coverage/`, `test-results/`), so there was nothing
local to delete; all of this is in the tree.

## 1. Stale config and docs

- `Dockerfile`, `fly.toml`, `.dockerignore`: a Fly.io static deploy from 2026-12-05. The
  game deploys on Vercel and nothing referenced them.
- The "Session Start Protocol" block in `CLAUDE.md`, `docs/INDEX.md` and `.contextignore`:
  scaffolding from a token-optimizer template that told every session to read
  `.claude/COMMON_MISTAKES.md`, `QUICK_START.md` and `ARCHITECTURE_MAP.md`, none of which
  exist (`.claude/*` is git-ignored apart from the hook and settings). `.claudeignore` is
  kept: its project-specific lines (worldcache, models) still say something true.
- `PROJECT_ANATOMY.md`: a generated file map dated 2026-12-05 with no generator in the repo,
  so it could only go staler (it gave the runtime 7,440 lines; it is 8,488). Its paragraph
  in `AGENTS.md` went with it.
- `.github/workflows/main.yml` (the Pake desktop build) stays: it is maintained, not stale.

## 2. Dead code and dependencies

knip (run with `pnpm dlx`, not added to the project) with `src/main.tsx`, the three
workers, `api/`, `scripts/*.mjs`, `tests/` and `e2e/` as entries found **no unused files and
no unused dependencies**. `sharp` shows as unlisted in `bench-world-stream.mjs`, which is
deliberate (an optional dynamic import with its own install hint).

It found 63 lines of value exports that nothing outside their module imports. Those still
used in their module lost `export`; those used nowhere were deleted:

- `trafficCellCoords` (`trafficVehicles.ts`) and `tonedGroundPlaneGeometry`
  (`groundGeometry.ts`, the run-to-end wrapper of the `...Job` generator the build uses).
- `ELEVATION_ULTRA_TILE_ZOOM`: z15 is not fetched anywhere; the inner patch uses z14.
- `roadDirectionAt` in `roadClearance.ts`, and with it `roadSegmentGrid`, the 40 m grid only
  it queried. The comment on `POINT_ON_ROAD_CELL_METERS` that explained why that grid was
  kept is trimmed to match.
- `CAR_BAY_LENGTH` in `osmProps.ts` (re-exported, never read).
- Re-exports no one took: `atGradeCarriagewayTestJob`, `roadDeckSamples`,
  `PAVED_PATH_MIN_DENSITY` from `threeWorld.ts`; `isStorefrontPoi`,
  `normalizeMapLibreFeaturesInSlices`, `resolveOutdoorPoiKind` from `maplibreProvider.ts`.

`CROSSING_CLEARANCE_SECONDS` in `trafficLights.ts` is unused but kept: it is the last term
of the zebra cycle the comment above it sums to 34 s.

The 96 exported types nothing imports were left alone: de-exporting them is churn with no
runtime effect, and several describe the `window.__TERMINALVELOCITY_*__` bridges.

## 3. Docs

- `docs/README.md` named `docs/screenshot-city.png` (it does not exist; the README shows
  `docs/sc1.jpg` .. `sc4.jpg`, made by `scripts/screenshots.sh`) and `docs/specs/`,
  `docs/plans/` (absent). Fixed, and the matching `.gitignore` negation dropped.
- `docs/suggestions/code-health.md` was marked all done on 2026-12-15; removed, with its
  row and theme in `suggestions/README.md`. The line counts there are refreshed.
- Markdown links that rendered broken (to 2026-08/09 suggestion and baseline files that are
  not in this repository) are unlinked in `PROGRESS.md`, `todo/performance.md` and
  `todo/play.md`; `todo/roadmap.md` and `story/suggestions.md` now point at
  `suggestions/`; the `hosting.md` row in `todo/README.md` is gone.
- Backticked citations of pre-2026-12-05 logs are left: `PROGRESS.md` and `todo/README.md`
  already say that history is not in `logs/`, and rewriting a hundred of them in a 160 KB
  file would bury real changes in the diff.
- `docs/story/` is the author's own notes and was not touched beyond the one broken link.

## 4. Large-file tidy

- `wrapAngle` existed eight times, byte for byte (runtime, camera rig, weapons, snapshot
  buffer, alight path, bus routing, shadow lead, traffic lights). It is now one function in
  `src/world/angle.ts`, in `world/` so both layers can import it, with a unit test.
- `GTA_VEHICLE_LAYOUT` moved from the runtime into `gtaVehicleCatalog.ts` (pure data
  beside the vehicles it describes), and the five `TRAFFIC_*` spawn numbers into
  `trafficVehicles.ts`, as `docs/suggestions/architecture.md` P1 proposed.

## Trade-offs and things left undone

- **The real decomposition of `terminalVelocityRuntime.tsx` and `threeWorld.ts` is not
  done.** `docs/suggestions/architecture.md` rates both as L effort and high/medium risk
  needing a spec and plan first, and the frame loop is one 7,000-line closure; moving pieces
  out of it is not a mechanical change. This pass only took what was already free-standing.
- `worldCacheKey` and the ground-grid key helpers stay in the runtime:
  `scripts/prefetch-world.mjs` (Vercel's `build:release`) loads them from that module, so a
  move would need a re-export there anyway.
- The 224 lint warnings (mostly `no-non-null-assertion`) are unchanged; they are an opt-in
  warning level, not dead code.

## Verification

```
pnpm test:lean   # lint 0 errors, 224 warnings (as before); typecheck clean;
                 # Vitest 343 files, 4032 passed, 3 skipped (baseline 342 / 4029 / 3,
                 # plus tests/world/angle.test.ts); Playwright @lean 11 passed (7.0m)
pnpm perf:build  # build fingerprint c4adfc6f on all three builds, same as on unmodified
                 # HEAD; the street fingerprints vary between runs on HEAD too
```

## Follow-ups

- Spec the runtime frame-loop decomposition before any further split (architecture.md P0).
