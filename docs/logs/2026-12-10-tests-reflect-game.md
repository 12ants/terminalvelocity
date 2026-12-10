# Bring the tests up to the game as it stands

Date: 2026-12-10
Branch: `feat/tree-variation` (open; this pass sits on top of its uncommitted
tree/playground/pool work, which already carried its own osmProps tests)
Worktree: none (in place)

## Scope

1. Update the tests so they reflect the game more.
2. Update the repo where possible.

## What was untested, and now is

An audit of same-path coverage (368 `src/` modules, 319 test files) found the
pure-logic surfaces with no test of their own. Seven new test files pin them:

- `tests/game/multiplayer/protocol.test.ts` — the wire protocol anyone in a room
  can speak: room-code normalization, `parseState` bounds (coordinates, pitch/roll,
  traffic variant, parked vehicle, seat claims), hit clamping and per-frame caps,
  encode rounding and optional-part omission, chat cleaning. This is the guard
  that keeps a hand-crafted event from putting a NaN into another player's scene.
- `tests/physics/broadphaseRaycast.test.ts` — grid pair dedup across cells, static
  re-indexing, and the slab/sphere ray tests the vehicle suspension trusts on
  every wheel ray.
- `tests/game/vehicles/gtaFlight.test.ts` — helicopter spool/hover/climb/dash/turn
  and airplane throttle, thrust, airbrake and the control-authority floor, by
  stepping the pure functions against a body whose quaternion the harness
  integrates (the flight steps only set angular velocity; the physics step turns
  the body, so a harness that doesn't integrate sees no lean at all).
- `tests/game/vehicles/gtaVehicleCatalog.test.ts` — door spring/latch behaviour,
  the spawn catalogue's scale/mass/handling invariants, the start modes, the
  feature flags pinned in their deliberate off state, and the teleport/config
  bounds.
- `tests/world/roads/pavementsRibbon.test.ts` — when a street takes a pavement or
  a deck sidewalk, driveway widths by class, the mitered ribbon frame every
  edge-sitting builder shares, the higher-diagonal quad cut, and endpoint stubs.
- `tests/world/build/geometry/groundGeometry.test.ts` — draw-distance cutoffs,
  the segmented ground plane, and `landuseColor` (including the swimming_pool
  blue from the 2026-12-09 pools change; colours compared by channel because
  THREE works in linear space).
- `tests/game/audio/satiePiano.test.ts` — note-to-frequency (enharmonics, octave
  doubling, A4 fallback), pan by register, and the shipped score data checked the
  way the piano consumes it.

## The blob 'direct' drag (docs/suggestions/testing.md P2)

The suggestion's known gap: the direct scheme's 0.08 dead zone was a hard cut in
the runtime (`terminalVelocityRuntime.tsx`), so the gentlest drag jumped straight
to a visible pace. Extracted as the pure `resolveDirectDrag` in `blobControls.ts`
beside the 'blobby' scheme, ramped out of the zone — `(magnitude - deadZone) /
(1 - deadZone)` — so a centred hold still stands, the pace is continuous from the
edge, and the view edge is still full deflection. The runtime calls it; the run
threshold still reads the raw drag magnitude, as before. Pinned by tests in
`tests/game/player/blobControls.test.ts`.

## E2E: traffic, past spawn (docs/suggestions/testing.md P1)

`e2e/traffic.spec.ts` gains a `@lean` test: board the first ambient parked car
through the bridge's existing `board(id)`, assert the rider phase is `driving`,
hold W until the car has travelled (polling speed alone won within half a metre
on the first attempt — displacement is polled while W is held), and leave with E.

## The one failing test in the baseline full run

The pre-change full suite (318 files, 3,730 tests) had exactly one failure:
`tests/App.test.tsx` "opens the map straight from MAP" at `findByRole('dialog')`.
It passes alone; under parallel load the 1 s default `findBy` wait starves.
`src/test/setup.ts` now sets `configure({ asyncUtilTimeout: 5000 })` — the wait
is for the machine, not the code path.

## Repo/docs updated

- `docs/PROGRESS.md`: Repository entry.
- `docs/todo/testing.md`: the App flake recorded and struck through.
- `docs/suggestions/testing.md`: counts refreshed (283 files/~3,200 tests →
  325 files/~3,800 tests); the traffic and blob-direct items marked done.
- Not done, deliberately: `@vitest/coverage-v8` (the P1 coverage suggestion)
  needs a new dependency and a baseline worth recording; still open there.
  `PROJECT_ANATOMY.md` is a generated snapshot (2026-12-05) with no generator in
  the repo, so it was left rather than hand-edited.

## Trade-offs and things left undone

- The full `@lean` slice was not run end to end; the new/extended traffic spec
  was run on its own (the AGENTS.md rule: a single spec needs no ask). The lean
  slice's known clock/timing specs (tunnels, street-follow) are unchanged.
- `resolveDirectDrag` changes feel at the very bottom of the drag range only;
  above the zone the ramp is within a few percent of the old cut.

## Verification

```
pnpm typecheck                          # clean
pnpm exec eslint <changed files>        # clean (4 GB heap, as the lint script sets)
npx playwright test e2e/traffic.spec.ts # 2 passed (spawn 1.3m, enter/drive/leave 3.0m)
pnpm check                              # lint + typecheck clean; vitest 325 files,
                                        # 3,825 passed, 3 skipped, 0 failed (719 s)
```

Baseline before this pass: `vitest run` 318 files, 3,726 passed, 1 failed
(the App map-dialog timeout above), 3 skipped. This pass: +7 test files,
+98 tests, and the one failure gone.

## Follow-ups

- Coverage reporting (`@vitest/coverage-v8`) per docs/suggestions/testing.md P1.
- Regenerate `PROJECT_ANATOMY.md` (no generator in-repo today).
- The tunnels/street-follow lean timing items in docs/todo/testing.md.
