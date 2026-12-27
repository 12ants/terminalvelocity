# The opening bus ride is smooth and keeps to the road

Date: 2026-12-27
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

leonel: "fix the bus intro drive so it is smoother and on the road". (The dirt and the darker
saloon asked for in the same message are another change.)

## What was wrong

Measured by stepping the opening ride over the shipped tiles at 30 ticks a second:

| | before | after |
| --- | --- | --- |
| metres driven with a wheel off the asphalt, of 1640 | 1130 | under 2 |
| furthest a wheel was off it | 2.4 m | 0 to 0.1 m |
| largest sideways jump in one tick | 0.57 m | 0.02 m |
| fastest turn | 1.88 rad/s | 0.56 rad/s |
| hardest braking | 2.5 m/s² | 1.2 m/s² |
| length of the ride | 144 s | 161 s |

- The route was the graph's junctions straightened to within 2.5 m, then shifted 1.9 m to the
  right. The streets on Djurgården are 6 m wide and the scaled bus is 3 m, so 1.9 m alone put
  the outer wheels past the edge.
- The shift was square to each leg of the route, so each axle jumped sideways at every corner.
- The rear axle was held at the start of the route until the bus had driven a wheelbase, so
  the body jumped 3 m forward on the first tick and then crept at half speed.

## The line the bus drives

`busDriveLine.ts` lays the line once, when the route is planned: a point every metre, from the
street's own centreline (not the snapped junctions), as far to the kerb side as leaves the
whole bus on the asphalt. It swings wide before a tight turn, as a driver does, since smoothing
the line cuts the corner. The constants came from trying 36 combinations on the opening ride:
shorter smoothing turned the wheel past the bus's lock, longer put the rear wheels on the kerb.

The car's auto drive steers towards a route instead of along it and had none of this, so it
keeps its old one: `resolveDriveRoute` beside `resolveBusRoute`.

## Speed

`buildRideProfile` gives a ceiling at each point and lets the bus speed up in between, which on
a point every metre became a saw. `easeRideProfile` turns it into one speed all along: slowing
at 1.2 m/s², pulling away at the old rate, eased between the two.

`findRouteSignalStops` took the first leg within 5 m of a stop line. With legs of a metre the
bus would have stopped 5 m short, so it takes the nearest.

## Trade-offs and things left undone

- One corner, 215 m before the end, is tighter for six metres than the bus's sheet says it can
  turn (6 m radius against 9.5). It is taken at walking pace. A wider turn there goes over the
  kerb. The console says so when the ride starts, as it does for any such corner.
- Rides planned on the map use the same line. On streets with parked cars nothing was changed.

## Verification

- The whole ride in the built game (software rendering, about 10 frames a second), asking the
  physics what stands under each wheel every frame: 24 476 of 24 476 answers were asphalt.
- `pnpm check`: lint 0 errors, types clean, Vitest 452 files, 5031 passed, 3 skipped, and one
  that timed out under load (`threeWorld.test.ts`, nearLodRadius) and passed on its own.
- Playwright: 18 passed (the `@lean` slice and the bus specs).
- Not looked at on a phone.

## Follow-ups

- None.
