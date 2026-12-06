# Ran every performance harness, and fixed two that measured the wrong tier

Date: 2026-12-06
Branch: `perf/2026-12-06-benchmarks` (open)
Worktree: none (in place)

## Scope

1. "Run extensive performance tests and write the results to the docs folder."
2. Install `sharp` and run `perf:stream` too.
3. Fix the `perf:baseline` quality bug found on the way.
4. Fix the `perf:build` quality preset bug found on the way.

## The run

Results and findings are in
[`performance/2026-12-06-benchmark-run.md`](../performance/2026-12-06-benchmark-run.md):
`perf:build` at six locations, three tiers and with retro off; `perf:drive` at four speeds;
`perf:stream` at three speeds plus offline and legacy; `pnpm build` chunk sizes;
`perf:baseline` under SwiftShader (and `--hardware`, which cannot reach the GPU headless on
this machine). The machine is a Celeron N2940, so the report gives ratios against an older
revision run on the same machine rather than absolute numbers to hold other runs to.

The comparison revision is `648869e` (2026-12-01), the oldest in this repository's history:
the 2026-11-09 commit behind PROGRESS.md's "1.1 s at 150 m/s" is not in it. The old tree was
exported with `git archive` into a scratch directory rather than checked out, so the
working copy never moved; it ran on today's `node_modules`, which its `package.json`
accepts.

`sharp` was added with `pnpm add -D` for the stream runs and removed afterwards, as
`bench-world-stream.mjs` asks; `package.json` and the lockfile are unchanged by this branch.

## `perf:baseline`: Performance captures measured Balanced

The script stored `{ quality }` under `terminalvelocity:render-options` with no `revision`.
`loadRenderOptions` reads an unstamped payload as written under the oldest defaults, and
the revision-5 migration ("a Performance payload that still matches its tier is read as
Balanced") applies, so both `initial-default` and `initial-performance` captured Balanced.
It showed in this run's JSON as `scenario.quality: performance` beside
`capture.renderOptions.quality: balanced`.

The script now stamps the revision, read from `renderOptions.ts` by regex rather than
copied, because a copied number would recreate the bug at the next revision bump. A
capture whose applied tier is not the one asked for fails instead of being written up. The
Playwright spec can't catch this: it checks the bridge's own tier against itself, never
what the script asked for. `initial-default` stores nothing now, because "default" named
a tier the default had since moved off.

Checked: `initial-performance` now reports Performance applied, at 174 draw calls and
0.55 M triangles a frame, against 531 and 2.36 M for the Balanced it used to measure.

## `perf:build --quality` did not apply the preset

`setRenderOptions({ ...DEFAULT_RENDER_OPTIONS, quality })` changed the tier field and left
every preset option at Balanced's. It now goes through `applyQualityPreset`, as the menu
does. An unknown tier is rejected; before, it would have built the default under the name
given. Balanced's fingerprint is unchanged (`6986953a`), so the default path built the same
world; Performance's changed (`b2f5f775` to `f7962d9e`) and now builds 10-11% faster;
High's is unchanged (`43e7f07e`), as its preset sets nothing the Node build reads.

## Trade-offs and things left undone

- No GPU number. Headless Chromium here gets SwiftShader with or without flags; a headed
  run would have opened a browser on the user's desktop, so it was not attempted.
- The regressions found (build +27% since 2026-12-01, the retro-off 1.4-1.7 s slice, the
  central-Stockholm slices, the main chunk) are recorded in `todo/performance.md`, not
  investigated.
- `.claude/settings.json` now sets `worktree.bgIsolation: none`, at the user's choice, so
  background sessions can edit in place.

## Verification

- `pnpm check`: lint and type-check clean (ESLint needed `NODE_OPTIONS=--max-old-space-size=4096`; it runs out of memory at the default heap on this 7.6 GB machine). Vitest: 308 files, 3,630 passed, 3 skipped, 659 s.
- `@lean` Playwright: 8 passed, 2 failed in 26.6 min under SwiftShader. Both failures are 60 s waits that ran out: `street-follow.spec.ts:22` in `gotoWorldReady`, and `tunnels.spec.ts:56` waiting for track sleepers. This branch changes nothing in `src/` or `e2e/`, so they come from this machine's speed, not from this branch. They should be rerun on faster hardware or in CI.

```
pnpm exec eslint scripts/perf-baseline.mjs scripts/bench-world-build.mjs   # clean
node scripts/bench-world-build.mjs --quality fast   # "--quality must be performance, balanced or high"
perf:build --runs 2 per tier                        # balanced fingerprint unchanged
perf:baseline --scenario initial-performance,initial-default --warmup 0 --duration 5
```

See the results below.

## Follow-ups

- Profile `648869e` against today's build (`node --cpu-prof`), see `todo/performance.md`.
- A GPU baseline, headed or on another host.
