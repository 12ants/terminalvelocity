# Performance suggestions

The performance model in [`../README.md`](../README.md#performance-model) is thorough and
the budgets are well chosen. The gaps are measurement, not design.

## P0 — Get a hardware baseline

**Evidence.** Every number in `docs/performance/` and every `pnpm perf:baseline` capture is
SwiftShader. A frame-time ranking built on software WebGL can invert on a real GPU (the
hilly world, shadows and the facade shader all behave differently under a real rasterizer).

**Suggestion.** Run `pnpm perf:baseline -- --hardware` on a GPU host, commit the capture to
`docs/performance/`, and mark the software numbers as "software WebGL" wherever they appear.
Until then, treat the ranking in `performance.md` as provisional.

**Effort.** S. **Risk.** Low.

## P1 — Make `perf:build` a regression gate

**Evidence.** `pnpm perf:build` produces a timed, fingerprinted world build from the shipped
tiles with no browser. It is the cheapest objective check that a change left the flat-world
build alone, but nothing runs it automatically.

**Suggestion.** Run `pnpm perf:build` in CI (or a pre-merge hook) and fail on a fingerprint
change or a build-time regression beyond a small threshold. This is the guard the god-file
decomposition in `architecture.md` needs.

**Effort.** S. **Risk.** Low.

## P1 — Document the current caps and budgets as numbers

**Evidence.** `renderOptions.ts` resolves quality tiers into caps (facade instances, near
and skyline distances, shadow map size); `renderBudget.ts` scales them under sustained drops.
The numbers live in code but not in one table.

**Suggestion.** Add a table to `docs/performance/` with the current caps per tier (the
default is Performance since 2026-11-29) and the frame/street budgets
(`WORLD_BUILD_BUDGET_MS` 4 ms, `CURTAIN_BUILD_BUDGET_MS` 12 ms). A reader can then see what
a change trades without reading three modules.

**Effort.** S. **Risk.** Low.

## P1 — Name the baseline scenarios for what they are

**Evidence.** `scripts/perf-baseline.mjs` defines `initial-default` (the Performance tier,
the actual default) and `initial-balanced` (the Balanced tier). The names are correct but the
default/balanced split is not obvious from the scenario list.

**Suggestion.** Rename to `default` and `balanced` (or add a comment) so a reader does not
assume `initial-balanced` is the default. Update the `--help` text.

**Effort.** S. **Risk.** Low.

**Status (2026-12-06).** Done the other way round: `initial-default` now stores no render
options and so measures whatever the default is (Balanced since 2026-12-05), `--help` says
so, and a capture whose applied tier differs from the one asked for fails. The tier it
asked for had been migrated away all along; see
[the benchmark run](../performance/2026-12-06-benchmark-run.md#harness-fixes-this-branch).

## P2 — Add a frame-time assertion to `perf:drive`

**Evidence.** `pnpm perf:drive` simulates a drive frame by frame and reports whether the
world and street layer keep up, but it does not fail on a regression.

**Suggestion.** Give it a `--max-frame-ms` budget and a non-zero exit on breach, so it can be
used as a gate for changes to the streaming and street-detail cadence.

**Effort.** S. **Risk.** Low.

## P2 — Re-check the streaming cadence under the new ambient cars

**Evidence.** The ambient traffic (`trafficVehicles.ts`) adds a GLB load and a body per
spawn, gated to one per 900 ms and capped at 7. It is unlikely to matter, but it is new work
on the frame loop.

**Suggestion.** Re-run `perf:drive` and `perf:baseline` with the default settings and
confirm the frame time is unchanged; record the result in the traffic log.

**Effort.** S. **Risk.** Low.