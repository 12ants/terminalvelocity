# Unused code out, with the tests that were all that ran it

Date: 2026-12-23
Branch: `claude/project-thread-iz34u1` (open)
Worktree: none (in place)

## Scope

"Clean the repository and remove superfluous tests". Read as: files and code the game does
not use, and tests that guard nothing. Not git history.

## How it was found

The cleanup of 2026-12-18 ran knip with `tests/` as entries, so code only a test imported
counted as used. This time knip ran without them. It listed 9 files and 88 exports. Most of
the exports are fine and stay: they are used inside their own module, or are a sliced build
job run to its end so a test can call it (`planTunnels`, `buildRoadElevationProfiles`).

## Unused code removed, each with its tests

- The World Editor's documents: `procedural/projectDocument.ts`, `resolveProceduralWorld.ts`,
  `presets.ts`, `defaultProject.ts`, `types.ts`, and `configureWorldRenderer`. The editor is
  not in the repository; what a player can change is `world/worldGeneration.ts`.
  `sampleWorld.ts` stays, since the shader warm-up draws it.
- The bus's bicycle-model kinematics (`stepBicycleModel` and the four helpers round it).
  The runtime drags the rear axle along the route instead.
- `exportObject3D.ts` and the two bus glTF exports.
- `clampPointToCabin`: the chase camera has been free to leave the bus since 2026-10-31.
- `trimTunnelInterior`, `roofRiseBound`, `clipToBox`, `selectParentDoors`,
  `assignEntrancesToParents`, `isAtShore`, `reentryAllowed`, `roomOfChannel`, and
  `groundCellFor` (another name for `groundCellSizeFor`).

## Superfluous tests removed

- One `App.test.tsx` test that was there twice under the same name; the fuller one stays.
- Two protocol tests in `multiplayerConfig.test.ts` that `protocol.test.ts` covers.
- The facade palette test that repeated the table of colours it was checking.
- The ground grid test in `terminalVelocityRuntime.test.ts`; the tier presets it alone
  checked moved to `renderOptions.test.ts`.

A search for tests with near-identical bodies turned up no others that check the same thing.

## Trade-offs and things left undone

- The stable siting and the story validator are unused by the game too, but stay:
  `docs/todo/play.md` plans the stable, and the validator checks the story files.
- Four models in `src/assets/models/props/` are used by nothing (`doors_pack`, `hazmat`,
  `kermit_dance`, `tv_crt`, 353 KB). They are the author's own files and not in the build,
  so they are kept.
- The skipped ball tests stay: they run again when the ball form is switched on.

## Verification

```
pnpm lint        # 0 errors, 308 warnings, as before
pnpm typecheck   # clean
pnpm test        # 359 files, 4207 passed, 3 skipped (before: 361 files, 4264 passed, 3 skipped)
pnpm build       # ok
playwright @lean # 11 passed, run as two shards side by side (5.2m)
```
