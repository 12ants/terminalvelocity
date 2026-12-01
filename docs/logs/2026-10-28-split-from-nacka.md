# Start snacka from nacka's world and game, without Author Studio, and reorganize src

Date: 2026-10-28
Branch: `main` (new repository)
Worktree: none (fresh repository at `/home/aa/gh/snacka`)

## Scope

1. Copy the essential files of `nacka` (at `23155ae`) into a fresh repository.
2. Leave out the Author Studio and anything that existed only for it; focus on world
   generation and the game.
3. Clean up and organize the file structure, and update the code to match.

## What was left out

- `src/author/`, `author/index.html` and the second Vite entry, `tests/author/` (11
  files), `e2e/author-studio.spec.ts`, and the "Editors" block with its "Open Author
  Studio" link in the World panel.
- `vendor/three-editor-r185/` (25 MB, only the model editor iframe used it) and
  `scripts/vendor-three-editor.sh`.
- `scripts/push.mjs` and `build-stamp.json`. `build-meta.ts` now stamps the build time
  directly; the stamp only made sense with a deploy remote that pushes through the script.
- Dependencies nothing imported: `@browserbasehq/stagehand`, `@cloudflare/vite-plugin`,
  `@vitejs/plugin-basic-ssl`, and their `allowBuilds` entries.
- nacka's history docs: 94 session logs, dated guides, specs, plans, superpowers notes,
  `docs/misc/`. `PROGRESS.md` and `TODO.md` were kept with a note that links into those
  refer to nacka. `docs/story/` was kept as is.

Kept on purpose, though only the old World Editor exercised them: `world/procedural/`'s
project documents and presets. They are deterministic world-generation rules with their
own tests, which is what this repository is for. Bus glTF export stays too; its tests are
game tests.

## Reorganization

`src/nacka/` was two things: the game, and a set of world styling rules (facades, roofs,
doors, neon, road style, traffic signals, grass). `world/` imported those rules 25 times,
so the scene builder depended on the game folder. The rules now live in `world/`, and the
only `world -> game` import left is the type-only `CameraMode` in `render/shadowLead.ts`
(`doorstep.ts` took `pointInRing` through a re-export in `game/randomSpawn.ts`; it now
imports it from `world/geo.ts`).

```
src/game/      camera/ vehicles/ player/ quests/   (was src/nacka/)
src/world/     terrain/ roads/ buildings/ props/ render/   around the core
src/ui/        components/ hooks/ styles/
src/assets/models/
```

The move was done by a one-shot script that resolved every reference to a real file and
recomputed it, rather than by string substitution: static and dynamic imports, `vi.mock`,
`new URL(..., import.meta.url)` for the GLBs and the decode worker, `ssrLoadModule('/src/...')`
in the prefetch and bench scripts, `import('/src/...')` inside an e2e `page.evaluate`, and
`src/...` path mentions in comments and docs. Imports across folders became `@/...`;
imports within a folder stay `./x`, so a later move of one folder does not touch files
that only talk to their neighbours.

Vitest's `include` used to list test directories one by one. A test moved into a
directory not on the list would have dropped out with the run still green, so it is now
`tests/**/*.test.{ts,tsx}`, and the counts below were compared before and after the move.

Three tests resolve the repository root with `../..` from their own location and read the
tile cache from it; they moved a level deeper, and their root was corrected to `../../..`.

## Fixes to tests that failed before any change

- `tests/App.test.tsx` "saves pickups after the throttle interval": it spied on
  `Storage.prototype.setItem`. On Node 26 the test environment has no jsdom `Storage`
  behind `localStorage`, so `src/test/setup.ts` installs a plain-object fallback whose
  `setItem` is its own property, and the prototype spy saw nothing. The test now spies on
  whichever object owns `setItem`. Reproduced with nacka's own `App.tsx`, so not caused by
  the copy.
- `tests/game/vehicles/busModel.test.ts` wheel-housing sweep takes 4.3 s alone against the
  5 s default and timed out under a loaded parallel run; it now has the `30_000` the repo
  already gives its other heavy tests.

## Trade-offs and things left undone

- Identifiers that carry the old name (`nackaRuntime.tsx`, `createNackaRuntime`,
  `NACKA_E2E_*`, `nacka.*` storage keys) were left alone. Renaming them is churn that the
  gate cannot fully check (storage keys, e2e env vars) and was not asked for.
- `nackaRuntime.tsx` (4.7k lines) and `threeWorld.ts` (3.2k lines) were moved, not split.
- `src/assets/models/horse2.glb` is referenced by nothing, here or in nacka. Kept, since
  it looks like a user-supplied asset rather than generated output.
- `tests/world/terrain/vegetation.test.ts` "stays cheap on a polygon kilometres across"
  asserts a 150 ms wall-clock budget and failed once during a full run on a 4-core
  machine at load average ~6.8; it passes run alone.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 165 files, 2017 tests (nacka: 176 files, 2052 tests, minus 11 author files)
pnpm build      # ok; blobCharacter/horse GLBs and the decode worker emitted
pnpm perf:build # world builds from vendor/worldcache through the rewritten module paths
pnpm test:e2e   # E2E_RESULT
```

## Follow-ups

- Rename `nackaRuntime`/`NACKA_*` if the project name is meant to change everywhere.
- Decide whether `horse2.glb` is wanted.
