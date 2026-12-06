# In a multiplayer room, skip the opening bus ride

Date: 2026-12-06
Branch: `worktree-mp-no-opening-vehicle` (open)
Worktree: `.claude/worktrees/mp-no-opening-vehicle`

## Scope

1. "In multiplayer mode, don't spawn a car at the beginning." There is no car at the start
   (`CAR_ENABLED` is false, the car is hidden until `applySpawnCar`); the only vehicle a
   player begins in is the scripted opening bus ride. That is what this removes.

## Skip the ride when a room is joined

`beginOpeningRide` (the START OVER / straight-to-intro path) and `applyStartOpeningRide`
(NEW GAME from the title) both check `controlRef.current.multiplayer`. With a room, the
phase goes to `done` and the player stands at the start on foot (`standAtStart`).

Why both paths: NEW GAME treats a `false` from `startOpeningRide` as "did nothing" and
stays on the title, so the multiplayer branch there returns `true` without boarding.

Why the ride is wrong in a room: it is a local script nobody else sees, and it carries the
player away from the friends they joined to meet.

## Trade-offs and things left undone

- A room joined from the menu *after* the ride has begun does not stop that ride; only a
  room present when the world becomes ready (a `?room=` link, or one set before NEW GAME)
  skips it.
- The opening cinematic's camera work is unchanged; only the vehicle is skipped.

## Verification

```
pnpm typecheck   # no errors
eslint           # terminalVelocityRuntime.tsx clean
pnpm test        # 308 files, 3630 passed, 3 skipped
pnpm test:lean   # vitest 308 files / 3630 passed; playwright 7 passed, 3 failed
```

The three `@lean` failures were app-smoke (click timeout), street-follow (loading curtain
never lifted) and tunnels rails (no sleepers). Re-run on the original runtime file in this
worktree: street-follow and tunnels fail the same way, so they predate this change;
app-smoke passed there, so its timeout looks like a load flake under software WebGL.

`pnpm check` as one command ran out of Node heap here; the parts were run separately with
`NODE_OPTIONS=--max-old-space-size=6144`.

## Follow-ups

- A unit or e2e test for the multiplayer skip; none was added.
