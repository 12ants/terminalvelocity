# Suggestions

Proposals from a read of the codebase, separate from the committed backlog in
[`../todo/`](../todo/README.md) and the structural debts in
[`../todo/known-gaps.md`](../todo/known-gaps.md). Nothing here is a commitment: each item is
a place to start, with the evidence that motivated it, an effort guess, and a priority.

## How to read an item

- **Priority** — P0 (do soon; blocks or risks other work), P1 (worth doing), P2 (nice to
  have).
- **Effort** — S (under a day), M (a few days), L (a week or more, needs a spec/plan first
  per the working agreements).
- **Evidence** — `path:line` or a measured number, so a suggestion can be checked or
  dropped.

## The files

| File | What it covers |
| --- | --- |
| [`architecture.md`](architecture.md) | The two god files, module boundaries, shared state. |
| [`testing.md`](testing.md) | E2E reliability, coverage, the hardware gap, flaky specs. |
| [`performance.md`](performance.md) | What is measured, what is not, and the ranking. |
| [`code-health.md`](code-health.md) | Lockfiles, dead flags, CI, dependencies, observability. |

## Cross-cutting themes

1. **Decompose the two orchestrators before adding more to them.** `terminalVelocityRuntime.tsx`
   (7,295 lines) and `threeWorld.ts` (6,003 lines) are the top structural debt; most new
   features land in one of them. See `architecture.md`.
2. **Measure on a real GPU.** Every frame-time figure in the repo is SwiftShader; the
   performance ranking is provisional until a hardware baseline exists. See
   `performance.md`.
3. **Make the slow E2E suite trustworthy.** Two `@lean` specs fail on clean `main` under
   software WebGL, and the full suite is ~10 min/spec here. See `testing.md`.
4. **Small hygiene wins are cheap.** A tracked `package-lock.json` in a pnpm-only repo, a
   dead feature flag, and no CI gate are all quick to fix. See `code-health.md`.