# Type-check the tests, one fast gate, and one copy of each doc

Date: 2026-11-01
Branch: `claude/practical-bohr-1t8kwa` (open)
Worktree: none (in place)

## Scope

"Update repo to simplify development and clarify code and documentation." Read as:

1. Make the gate catch what it currently misses.
2. Fewer, more obvious commands and scripts.
3. Remove code that nothing runs.
4. One accurate copy of each piece of documentation instead of several drifting ones.

## Type-checking tests and e2e

`tsconfig.json` included only `src/`, and Vite and Vitest both strip types without checking
them, so nothing ever type-checked `tests/` or `e2e/`. Including them surfaced 52 errors,
all fixtures that had fallen behind the types: callbacks added to `RuntimeOptions`
(`onVehicleKind`, `onOpeningHold`, `onPhoneFound`), `StaminaPickup.key`,
`LampPlacement.y/facing/onDeck`, `RoadPatch.fan`, `WorldArea.kind`,
`WorldBuildDiagnostics.sliceHistogram`, `RenderOptions.retro` and others. Fixed in the
fixtures, not by loosening types. The render-options fixture now spreads
`DEFAULT_RENDER_OPTIONS` so the next new option does not break it again.

One error was a real test bug: `threeWorld.test.ts` filtered props with
`kind !== 'traffic-light'`, a kind that does not exist (`'traffic-signal'` does), so the
filter did nothing. The assertion passes over every prop, so the filter is removed rather
than "fixed" into excluding signals, which would have weakened it.

The `replace` tests build worlds with fake sources (`'open'`, `'water-datum'`) only so the
two scene roots differ by name; `worldData` now takes a string and says why. The
`stamina-save` e2e imports Vite-served `/src/...` paths inside `page.evaluate`; they are
held in variables so tsc does not resolve them from disk, and typed with
`typeof import(...)`. `scripts/lib/*.d.mts` give the two tested `.mjs` helpers types
rather than turning on `allowJs`, whose inferred types were too narrow to be useful.
Three story tests relied on Vitest globals; they now import from `vitest` like every other
test, so the tsconfig does not need the globals types.

## Scripts

- `pnpm check` = lint + typecheck + Vitest. `test:lean` and `test:all` are now `check` plus
  their Playwright part, so the three cannot drift. `leanTestSuite.test.ts` asserts that
  composition, and that the tsconfig includes `tests` and `e2e`.
- `scripts/screenshot.mjs`, `capture-screenshots.mjs` and `perf-baseline.mjs` defaulted to
  `127.0.0.1:7790`, which is Playwright's port; `pnpm dev` serves on 7777, so following
  the docs ("start `pnpm dev`, then run the script") reached nothing. They default to 7777.
- `pnpm screenshot` replaces `scripts/screenshot.sh`, which only forwarded to the `.mjs`.

## Dead code

`src/world/normalize.ts` held `normalizeOsmElements`, the Overpass normalizer behind the
Stored source that PROGRESS.md records as removed. Only its own test called it, and
`ensureClosed` was called by nothing. What was live, the preview-grid fallback, is now
`src/world/previewWorld.ts`, with a test of `mergeWithPreview`'s threshold. The road-width
reasoning that lived on the dead table moved onto the live one in `maplibreProvider.ts`.

## Documentation

- AGENTS.md is the one home of the working agreements and command list. docs/README.md
  keeps the map, data flow, performance model and helper scripts; README.md keeps the
  player-facing text and points at both. CLAUDE.md leads with the project, and its RTK
  section is cut from a generic ~130-line reference to the paragraph this repo needs.
- README.md and AGENTS.md still described two providers and a "Stored" source. Corrected.
- docs/README.md said `test:all` skipped the type-check and `test:lean` skipped it too
  (both ran it), said "three budgets" over a list of four, and both maps omitted the
  spawnable gta vehicles.

## Trade-offs and things left undone

- `pnpm typecheck` now takes about 10s instead of a few: it checks ~190 more files.
- `.claude/settings.json` has a Stop hook that posts the end of every assistant message to
  a public ntfy.sh topic. Left as is: it is the owner's choice, but anything in those
  messages is readable by anyone who knows the topic name.
- PROGRESS.md and the older logs still say "pill" for the walker. That is the code's own
  name (`PILL_BALL`, `CATEGORY_PILL`), so the maps now say "the pill (the walker, drawn as
  the boxman)" instead of renaming anything.

## Verification

```
pnpm check      # lint clean, typecheck clean (src, tests, e2e), Vitest 185 files / 2307 tests
pnpm test:e2e   # 30 passed (29.3m); the first attempt failed every spec at browser launch
                # (pinned Chromium 1234 missing), re-run with NACKA_E2E_CHROMIUM -> 1243
```

## Follow-ups

- None new in `docs/TODO.md`; its "tests are not type-checked" item is struck through.
