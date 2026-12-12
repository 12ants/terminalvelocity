# Auto drive for every vehicle

Date: 2026-12-12
Branch: `feat/auto-drive` (open)
Worktree: `.worktrees/autodrive`

## Scope

An autopilot for any vehicle: follow the road network to a map-picked destination obeying
signals, with a key toggle; helicopter and airplane included.

## Autopilot

`game/vehicles/autoDrive.ts` is pure (no three.js). Ground vehicles use pure pursuit with
corner, stop and red-light speed limits reusing the bus's `busRouting` profile and
`nextBlockingSignalStop`. The helicopter climbs, cruises and hovers; the airplane rolls,
climbs out, holds altitude with heading-rate damping and circles over the destination.
Any manual input cancels it. `U` opens the map (`BusOverMap` with `mode` drive or fly) and
toggles it off; the legend shows an AUTO chip.

## Trade-offs and things left undone

See `docs/todo/vehicles.md`, "Auto drive": no landing, no obstacle avoidance, no real
physics playtest, no touch button.

## Verification

```
pnpm vitest run tests/game/vehicles/autoDrive.test.ts   # 10 passed
pnpm check                                              # see commit message
```

## Follow-ups

In `docs/todo/vehicles.md`.
