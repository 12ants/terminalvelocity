# Free chase camera aboard, faster pull-in, stop lamp by the doors

Date: 2026-10-31
Branch: `claude/game-web-app-ux-b89hk6` (open)
Worktree: none (in place)

## Scope

1. The bus should not affect the chase camera, so the camera can be inside or outside the bus.
2. Make the bus's pulling-in faster.
3. Light a red lamp by the doors when GET OFF is pressed.

## Chase camera (1)

The chase camera aboard was clamped into the cabin box (`clampPointToCabin`), both its
target and its eased pose. That pinned any pulled-back or swung-round view against the
inside of a wall. Both clamps are gone. The boom is still held in the bus's frame, so it
turns with the bus. Building occlusion (`resolveBoomOcclusion`) now applies aboard too,
since a boom that can leave the bus can also reach into a building. `clampPointToCabin`
stays exported as the definition of the cabin box, and its tests still hold.

## Pull-in (2)

A requested stop was braked at `BUS_BRAKE` (2.5 m/s²), the rate the corner planning
assumes. From 12 m/s that was about five seconds of coasting, plus a 2 m run-out crept
through at walking pace, plus over a second waiting for the doors (0.35 s time constant
to 95 % open). Now:

- `BUS_STOP_BRAKE` = 4.5 m/s², for the stop distance, the stopping ceiling and the
  deceleration itself, but only while a requested stop is ahead. Red signals keep 2.5.
  `advanceRideSpeed`, `busStopDistance` and `stoppingSpeedLimit` take the rate as an
  optional last argument that defaults to `BUS_BRAKE`, so the ETA estimate and the
  profile planning are unchanged.
- `BUS.stopMargin` 2 → 1 m.
- `BUS_DOOR_TAU` 0.35 → 0.2 s.

## Stop lamp (3)

`bus:stop-lamp` is one flat-colour box over the doorway. It passes straight through the
side wall, so the same lamp is seen from the aisle and from the street. It is dark red
when off and an untonemapped bright red when lit. `setBusStopRequested` sets it every
frame from `isStopRequestedPhase` (braking, door-opening, alighting). It comes on at the
press (GET OFF, B, the driver's yes, or the end of the line) and goes out once the rider
is off, with no state of its own to forget to clear.

## Trade-offs and things left undone

- The lamp lights nothing around it; a point light per bus was not worth its cost for a
  one-second signal.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 172 files, 2144 tests passed
playwright test bus-alight bus-interior-walk driver-dialogue opening-cinematic
                # 6 passed (NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium)
```
