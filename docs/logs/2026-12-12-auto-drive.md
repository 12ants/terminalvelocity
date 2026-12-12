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

## Obstacles

Ground autopilot brakes for what is dead ahead. `autoDriveSensor.ts` casts three rays
(centre and both edges of the width) from the nose along the heading, against cars, buses,
trains and people only, out to `obstacleSenseRange(speed)` (the stopping distance, a 4 m
standoff and a margin, 15 to 50 m). The nearest hit goes into the pose as `clearance` and
`driveGround` takes it as one more speed ceiling, `stoppingSpeedLimit(clearance - 4 m)`,
beside the corners and the red lights. It is a brake and not a steer on purpose: roads
here are a lane or two wide and there is no map of the free space beside the route to steer
into, so going round is a separate piece of work.

Props and buildings are left out of the mask deliberately. A ray along the nose on a bend
meets the lamp post or the house on the outside of it, and a car that stops for that cannot
steer until it moves, so it would sit there for good. Cars knock breakaway props aside
anyway. The cost is that a bollard or a wall dead ahead is still driven into.

## Trade-offs and things left undone

See `docs/todo/vehicles.md`, "Auto drive": no landing, no steering round obstacles, no real
physics playtest.

## Verification

```
pnpm vitest run tests/game/vehicles/autoDrive.test.ts   # 10 passed
pnpm check                                              # see commit message
```

## Follow-ups

In `docs/todo/vehicles.md`.
