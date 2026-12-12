# Auto drive for every vehicle

Date: 2026-12-12
Branch: `feat/auto-drive`, continued on `claude/gracious-hamilton-t0vhc7` (open)
Worktree: `.worktrees/autodrive`, then none (in place)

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

## From the menu and the touch screen

Continued the same day: the game menu's Travel section has an `Auto drive…` row
(`Autopilot…` in a helicopter or airplane, `Stop …` while it is on, `U` as its hint),
shown only in the car, on the horse or in a spawned vehicle, since anywhere else it would
open a planner whose route nothing can follow. Starting from the menu opens the planner in
the menu's place, as Bus route does; stopping closes the menu, since there is nothing left
to show. The touch bar gains an `AUTO ON/OFF` toggle in the same modes: on a phone the
joystick is the only other way to cancel it, and touching it to stop also steers.

## Trade-offs and things left undone

See `docs/todo/vehicles.md`, "Auto drive": no landing, no obstacle avoidance, no real
physics playtest.

## Verification

```
pnpm vitest run tests/game/vehicles/autoDrive.test.ts   # 10 passed
pnpm check                                              # see commit message
```

## Follow-ups

In `docs/todo/vehicles.md`.
