# Verification history

Part of the [progress folder](README.md). 

2052 Vitest tests across 176 files and 29 Playwright e2e specs, lint and `pnpm typecheck`
clean, after merging `ccr-c54c206e-9sc9gj` into `main` (2026-10-25; all passing). Before
that: 2019 Vitest tests across 174 files and 28 Playwright e2e specs, with `pnpm typecheck`
now in the gate (2026-10-25; all passing, see
`docs/logs/2026-10-25-play-through-bug-sweep.md`).
Before that: 1989 Vitest tests across 171 files and 28 Playwright e2e specs (2026-10-25; all
passing, see `docs/logs/2026-10-25-phone-pickup-and-opening-fixes.md`). Before that: 1979 Vitest
tests across 170 files and 25 Playwright e2e specs (2026-10-25; all passing,
see `docs/logs/2026-10-25-load-time.md`). Before that: 1759 Vitest tests across 156 files
and 19 Playwright e2e specs (2026-10-17; all passing,
see `docs/logs/2026-10-13-cinematic-world-and-camera-pass.md`). Before that: 1124 Vitest tests across 123 files in `tests/` (as of 2026-08-06; all passing), plus 16
Playwright e2e specs for the HUD, camera modes, world surfaces, the nearby panel, the
inspector, and the bus planner — all 16 passing as of 2026-08-06, after fixing two failures
the full suite surfaced (a devMode-gated test gap and a lazy-import timeout; see
`docs/logs/2026-08-06-e2e-suite-fixes.md`). `pnpm test:all` is the gate.
