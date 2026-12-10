# Testing suggestions

The unit suite is strong (325 test files, ~3,800 tests, no `@ts-ignore`/`any` in `src/`). Updated 2026-12-10.
The gaps are in E2E reliability, coverage visibility, and the hardware the numbers come from.

## P0 — Make the E2E gate trustworthy on this host

**Evidence.** On clean `main` (branch stashed), two `@lean` specs fail identically:

- `e2e/street-follow.spec.ts:22` — `.world-curtain` never reaches 0 within
  `WORLD_READY_TIMEOUT` (240 s).
- `e2e/tunnels.spec.ts:56` — `window.__TERMINALVELOCITY_TUNNELS__.track().sleepers` stays 0 for 60 s.

Both are "world not ready in time" waits under software WebGL, not logic failures, but a
gate that is red on `main` teaches people to ignore it.

**Suggestion.** Either raise `WORLD_READY_TIMEOUT` for these two, or split the
`@lean` slice into a `@smoke` subset that is known-green on the host and a `@lean` subset
that needs a GPU. Record the split in `e2e/worldReady.ts`. Do not weaken the assertions;
change the wait budget or the host.

**Effort.** S. **Risk.** Low.

## P0 — Add a hardware performance baseline

**Evidence.** Every frame-time figure in `docs/performance/` and every `perf:baseline`
capture is SwiftShader (software WebGL). The performance ranking is provisional.

**Suggestion.** Run `pnpm perf:baseline -- --hardware` on a real GPU once, commit the
numbers to `docs/performance/`, and label the software figures as such. This unblocks the
ranking in `performance.md`.

**Effort.** S (one run). **Risk.** Low.

## P1 — Turn on coverage reporting

**Evidence.** There is no coverage config in `vitest.config.ts` or `package.json`, so the
untested surface is invisible.

**Suggestion.** Add `@vitest/coverage-v8` and a `pnpm test:coverage` script, and record the
baseline. Then target the lowest-covered `src/world/` and `src/game/` modules with pure
unit tests (the repo already favours extractable, pure logic).

**Effort.** S. **Risk.** Low.

## P1 — Test the traffic feature end to end, not just spawn — **done 2026-12-10**

`e2e/traffic.spec.ts` now boards the first ambient car through the bridge's existing
`board(id)`, asserts the rider phase is `driving`, holds W until the car has travelled,
and leaves with E.

**Evidence.** `e2e/traffic.spec.ts` asserts cars spawn and are real bodies, but not that
one can be entered and driven.

**Suggestion.** Extend the spec (or add one) to walk to the nearest car, press E, assert the
mode becomes `driving`, drive a few metres, and exit. The dev bridge
(`window.__TERMINALVELOCITY_TRAFFIC__`) already exposes the list; add a `nearest()` helper if needed.

**Effort.** M. **Risk.** Medium (software-WebGL timing); keep it `@lean` and generous.

## P1 — Replace the `resolveCurrentStreet` heuristic with a tested pure function

**Evidence.** `docs/todo/known-gaps.md` records that vector tiles carry no link from a
road's geometry to its label, so the street name is "nearest plausible name".

**Suggestion.** Extract the choice into a pure function with a fixture set (label in tile,
label missing, two candidates) and test the held-between-points behaviour. This turns a
known heuristic into a documented, regression-guarded one.

**Effort.** S. **Risk.** Low.

## P2 — Cover the blob 'direct' dead zone — **done 2026-12-10**

`resolveDirectDrag` now lives in `blobControls.ts` (extracted from the runtime),
ramps out of the 0.08 dead zone instead of jumping, and is pinned by
`tests/game/player/blobControls.test.ts`.

**Evidence.** `docs/todo/known-gaps.md`: the 'direct' scheme jumps from 0 to 0.08 rather
than ramping off the centre; 'blobby' was fixed but 'direct' was left.

Done: the ramp is `(magnitude - deadZone) / (1 - deadZone)`, rescaled so the zone
still stands still and the view edge is still full deflection.

## P2 — Isolate the known clock-dependent specs

**Evidence.** The tunnels train spec is clock-dependent (see
`docs/logs/2026-12-03-ambient-traffic-vehicles.md` and the tunnels log history), and the
full suite is ~10 min/spec here.

**Suggestion.** Tag the clock-dependent specs and run them with a fixed clock or a
`page.clock` API where Playwright supports it, so they are deterministic rather than
timing-sensitive.

**Effort.** M. **Risk.** Medium.