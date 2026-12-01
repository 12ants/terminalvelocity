# Animated GTA vehicle entry, exit and sedan physics

Date: 2026-10-31
Branch: `feat/gta-vehicle-transitions` (open)
Worktree: none (existing isolated cloud checkout)

## Scope

Expanded Snacka's gta1111 integration with the requested entry/exit animations and physics.
The user approved the design by asking to continue.

## Driver interactions

The shipped GLB seat and entrance markers now select the driver door in three dimensions.
Actual clip durations drive alignment, opening, seating, closing and exiting. Repeated
interaction input is ignored during a transition. The visible driver follows the vehicle's
full orientation, with local transition movement interpolated alongside the vehicle pose.
Optional doors are supported, including the doorless airplane. Door hinges retain their
authored transforms and use damped springs with acceleration response.

The occupant's physics body is removed while attached: collision masks alone did not stop
suspension rays from hitting it. Exiting checks buildings, props and other vehicle hulls,
then transfers linear plus angular point velocity at the exit. Airborne exits preserve
height and fall. Explicit teleporting and entering other modes clear inherited momentum.
Removal during boarding safely detaches the occupant; if no validated position exists,
the occupied vehicle is retained and the removal count reports only actual removals.

## Sedan physics

The imported sedan now has five automatic forward gears with a 0.2-second torque cut,
braking before reverse, spring steering that reduces lock with speed, and a rear-wheel
handbrake. Forces are tuned for Snacka's existing 1250kg chassis and raycast wheels.
Existing original-car handling and aircraft controls remain in place.

## Runtime regression found during playtesting

When opening-route loading failed, the invisible bus still had a driven collider at the
origin. It overlapped the default sedan spawn and launched the sedan. The bus body now
enters the physics world when the ride becomes visible and leaves when it becomes hidden.
The sedan browser test deliberately spawns at the initial location to cover this case.

## Review

A fresh whole-branch review identified unsafe forced-exit fallback, a disappearing blocked
exit hint, stale momentum after relocation and missing local-pose interpolation. All four
were addressed. The forced-removal fallback has a dedicated blocked/clear regression test.

## Trade-offs and follow-ups

Passenger switching, vehicle persistence, water handling and replacement aircraft physics
remain outside this integration. Live map tiles are denied by the cloud network policy;
browser runs use the repository-supported offline world-cache build. Live streaming and
opening routes still require validation with network access.

## Verification

- `pnpm lint`, `pnpm typecheck`: passed on the final implementation.
- `pnpm build`: passed; existing large-chunk warnings remain.
- `pnpm test:all`: lint, types and all 172 unit-test files / 2,136 tests passed;
  broad browser run stopped after 5 passed, 1 interrupted and 23 not run once the
  separate opening-cinematic check confirmed the environment blocker. This is not a
  green full-suite result. The passing browser checks cover app/HUD startup, ball form,
  bus alighting, bus interior walking and the affirmative driver dialogue.
- Final focused unit regressions: 5 files / 55 tests passed, including the newly added
  forced-removal case.
- Final Chromium vehicle playtests: 3 / 3 passed for sedan, helicopter and airplane.
- Separate mid-boarding removal playtest: 1 / 1 passed.
- Captures inspected: entry animation beside the sedan, seated helicopter presentation,
  and the walker returned beside the sedan. Browser artifacts are under ignored `test-results/`.
- `git diff --check`: passed.

- Separate opening-cinematic check: 1 failed, 1 not run (`--max-failures=1`).
  The log reports `opening ride route unavailable: fetch-failed`; no opening ride means
  the expected `is-cinematic` class is absent. Re-run the complete browser gate when live
  map-route access is available.
