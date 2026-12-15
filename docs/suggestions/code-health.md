# Code-health suggestions

The code is in good shape: no `any`/`@ts-ignore` in `src/`, comments explain "why" rather
than "what", and debug bridges are dev-only. The items below are small, mostly mechanical.

> **Status, 2026-12-15:** all done ([log](../logs/2026-12-15-code-health.md)). The
> lockfile and MapLibre items were already true when checked; the rest landed then.

## P0 — Remove the tracked `package-lock.json`

**Done** (already): it is not tracked and is in `.gitignore`.

**Evidence.** Both `package-lock.json` and `pnpm-lock.yaml` are tracked, but the project is
pnpm-only (a `preinstall` guard rejects npm/yarn, per `AGENTS.md`). A tracked npm lockfile
invites an accidental `npm install` to "fix" it and desyncs the two.

**Suggestion.** `git rm package-lock.json`, add it to `.gitignore`, and keep
`pnpm-lock.yaml` as the single source of truth.

**Effort.** S. **Risk.** Low.

## P0 — Add a minimal CI gate

**Done**: `.github/workflows/check.yml`.

**Evidence.** There is no `.github/` directory; Vercel deploys every push, but
nothing runs `pnpm check` on a pull request.

**Suggestion.** Add a `.github/workflows/check.yml` that runs `pnpm check` (lint +
typecheck + Vitest) on push and PR. It is the fast gate the working agreements already rely
on; making it automatic catches the stale-fixture class of bug that only `pnpm typecheck`
sees. Keep the E2E suite out of PR CI (too slow under software WebGL) and run it on a GPU
runner or on demand.

**Effort.** S. **Risk.** Low.

## P1 — Resolve the dead `GET_UP_BUTTON_ENABLED` flag

**Done**: the flag, the button and its plumbing are deleted.

**Evidence.** `src/game/terminalVelocityRuntime.tsx:701` sets `GET_UP_BUTTON_ENABLED = false`, and it
gates two call sites (lines 3376 and 6651). The "get up" button is therefore unreachable.

**Suggestion.** Either wire it to a setting and test it, or delete the flag and the two
branches. A permanently-false flag is a small trap for the next reader.

**Effort.** S. **Risk.** Low.

## P1 — Confirm `maplibre-gl` is code-split

**Done** (already split by `React.lazy` in `App.tsx`); noted in `docs/README.md`.

**Evidence.** `maplibre-gl` is a large dependency, imported by
`src/ui/components/OverMap.tsx`, `BusOverMap.tsx` and `App.tsx`. It is only needed for the
map overlays.

**Suggestion.** Confirm the overlays are lazy-loaded (dynamic `import()` / `React.lazy`) so
the base game bundle does not pay for MapLibre. If they are already split, note it in
`docs/README.md`; if not, split them.

**Effort.** S. **Risk.** Low.

## P1 — Keep the type-hygiene bar, and enforce it

**Done**: `eslint.config.mjs`.

**Evidence.** `grep` finds no `: any`, `as any`, or `@ts-ignore` in `src/`;
`typescript-eslint`'s recommended config is already on.

**Suggestion.** Keep `@typescript-eslint/no-explicit-any` at error (not warn) and add
`no-non-null-assertion` as a warning, so the current clean state does not drift. This is a
one-line config change.

**Effort.** S. **Risk.** Low.

## P2 — Make the debug bridges discoverable

**Done**: the Dev bridges table in `docs/README.md`.

**Evidence.** `?dev=1` installs `window.__TERMINALVELOCITY_TUNNELS__`, `__TERMINALVELOCITY_TRAFFIC__`,
`__TERMINALVELOCITY_PERFORMANCE__`, the bus rider bridge and the place bridge, each in its own module.

**Suggestion.** Add one line to `docs/README.md` listing the dev bridges and what each
exposes, so a new test author finds them without grepping. The pattern is already consistent;
only the index is missing.

**Effort.** S. **Risk.** Low.

## P2 — Add a `test:coverage` script

**Done**: `pnpm test:coverage`.

Cross-referenced from [`testing.md`](testing.md): add `@vitest/coverage-v8` and a
`pnpm test:coverage` script so the untested surface is visible. Keep it out of `pnpm check`
(coverage slows the fast loop) and run it on demand.