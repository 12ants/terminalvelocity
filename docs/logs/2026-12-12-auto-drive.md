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

## Going round

Same day, asked for next: steer round rather than wait. Passing is a lateral offset on the
pursuit target, a lane (`PASS_OFFSET`, 3.2 m) left or right of the route, so the lookahead
turns it into a lane change with no separate path planner. The decisions:

- **Only standing things.** What is ahead has its speed estimated from the vehicle's own
  speed and how fast the gap opens, smoothed over half a second (the rays catch corners and
  the gap jumps). Under 1.5 m/s for 1 s, within 24 m, is standing. Moving traffic is only
  followed: overtaking it would need oncoming-traffic judgement this does not have.
- **Stop further back from it.** Standing obstacles get a 10 m standoff instead of 4 m. A
  car cannot steer out round something from a bumper's length behind, and the first version,
  which decided only after stopping 2.5 m short, crept into it. Deciding while still rolling
  up gives the lane change room.
- **Which side.** The side lines are read only while blocked or passing, since a physics ray
  walks every body in the world. They see walls and props as well as vehicles, and must be
  clear 14 m further than the obstacle is (a bus's length plus room to come back). Left
  first: traffic keeps right here.
- **Not a red-light queue.** A car standing with a red light just beyond it is the queue,
  and going round it would put the car in the oncoming lane at a junction; nor so near the
  route's end that there is no road to come back on.
- **Coming back.** Once 16 m past where it stood, and the home lane (read from the vehicle,
  which is a lane over by then) is clear ahead.
- **Giving up.** Stuck 5 s in the passing lane and it returns and waits.

The closed-loop tests drive the bicycle model through a real physics world with the real
sensor: past a car and a bus on the left, on the right with a wall on the left, behind both
when neither side is open, and in the queue at a red light.

## Re-routing when lost (2026-12-13)

Lost used to hand back with "Off route, manual control." Now the drive asks the map's own
planner (`resolveBusRoute`) for a road from where the vehicle is to the destination it was
driving to, and carries on along that (`rerouteAutoDrive`, keeping its pace). Choices:

- **Stand braked while it asks.** A lost drive's controls were already a stop, so nothing
  had to change in the controller; driving on would mean steering with no route to follow.
  The planner fetches road data and can take seconds.
- **One request in flight, an answer only for its own drive.** `autoDriveReroute.ts` keeps
  the request, aborts it on `reset` (the player taking over, a new drive, a teleport, a mode
  change, all through `clearAutoDrive`), and drops an answer whose drive has gone.
- **Three tries a drive.** A place the planner keeps routing through and the vehicle keeps
  losing (a climb the physics cannot make, a junction it overshoots) would otherwise have
  it stop, ask and set off for good. Past that, or when the planner finds nothing, it hands
  back as before.

The planner is injected, so the tests drive the request, the abort and the cap with a fake.

## Trade-offs and things left undone

See `docs/todo/vehicles.md`, "Auto drive": no landing, no real
physics playtest.

## Verification

```
pnpm vitest run tests/game/vehicles/autoDrive.test.ts   # 10 passed
pnpm check                                              # see commit message
```

## Follow-ups

In `docs/todo/vehicles.md`.
