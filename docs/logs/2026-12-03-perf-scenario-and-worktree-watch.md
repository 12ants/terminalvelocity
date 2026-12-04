# Perf scenario rename and a Vite watch ignore for worktrees

Date: 2026-12-03
Branch: `improve-clarity-and-hygiene` (open)
Worktree: none (in place)

## Scope

Two low-risk hygiene fixes from a project analysis, both already named in the backlog:

1. `perf:baseline`'s default scenario said `initial-balanced` for what is now the
   Performance tier (the default since 2026-11-29).
2. The Playwright dev server watched `.worktrees/`, so creating a worktree mid-run
   full-reloaded the page under the running spec.

## Perf scenario rename

`SCENARIOS` gained `initial-default` (`quality: 'performance'`), and the default
`options.scenarios` is now `['initial-default']`. `initial-balanced` is kept as an
explicit Balanced-tier scenario, so a capture that wants the old tier still names it.
The old name measured a tier that is no longer the default; a capture labelled
`initial-balanced` today would mislead the next reader into thinking Balanced is the
out-of-box experience.

## Vite watch ignore

`server.watch.ignored: ['**/.worktrees/**']` in `vite.config.ts`. Worktrees are the
documented convention (`AGENTS.md`), and the e2e harness starts its own dev server, so
without this a `git worktree add` during a run reloads the page under whatever spec is
mid-flight (`phone-pickup.spec.ts`, 2026-11-01).

## Doc clarity

- `docs/todo/testing.md`: the two desktop `hud-mobile` specs are marked fixed; the three
  touch layouts are noted as still open (their route aborts tile fetches, so a world-ready
  start is impossible there).
- `docs/todo/testing.md`: the `tunnels.spec.ts` clock-dependence entry now states the real
  blocker (the bridge exposes one `first` car, not a list) and the two concrete fixes,
  rather than implying a spec-only change that the bridge does not allow.

## Trade-offs and things left undone

- The e2e flake fixes (hud-mobile start-screen, tunnels clock dependence) and the
  hardware baseline are larger and left for their own passes; they need a real GPU or a
  harness change, not a doc edit.
- No `any` types were removed because there are none in `src/`: every grep hit was the
  English word in a comment. The strict-TS guarantee is already airtight.

## Verification

```
pnpm lint      # clean (NODE_OPTIONS=--max-old-space-size=4096; the 2 GB default OOMs)
pnpm typecheck # clean
pnpm test      # 3334 passed, 3 skipped, 3 failed (pre-existing timeouts, see below)
```

The 3 failures are 5 s test timeouts in files this change does not touch
(`mergeGeometriesJob.test.ts` and two others) and reproduce in isolation on this host;
they are the documented software-renderer/host-contention slowness, not a regression.
The changed files are a Vite config key, a script constant, two e2e specs, and docs.

## Follow-ups

- Run `pnpm perf:baseline -- --hardware` on a real GPU; the scenario is now `initial-default`.
- Fix the five `hud-mobile.spec.ts` specs to pass the start screen first.