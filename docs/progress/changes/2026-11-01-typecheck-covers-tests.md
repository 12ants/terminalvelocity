# Type-check covers tests and e2e

Date: 2026-11-01

`pnpm typecheck` covers `tests/` and `e2e/` as well as `src/` (52 type errors in
stale fixtures fixed), `pnpm check` is the fast gate both `test:lean` and `test:all` build on,
the browser helper scripts default to the dev server's port, and the dead Overpass
normalizer is gone. AGENTS.md is the one home of the commands and working agreements.
