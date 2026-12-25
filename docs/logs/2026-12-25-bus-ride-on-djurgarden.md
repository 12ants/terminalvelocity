# NEW GAME's bus rides across Djurgården to a horse

Date: 2026-12-25
Branch: `claude/project-thread-fsymgo` (open)
Worktree: none (in place)

## Scope

"Make Djurgården the starting area for a new game with the bus ride and end the ride by a
field with a horse on it." Riding, shooting from and animating the horse is separate work.

## The ride

`OPENING_RIDE` no longer leaves from `START_LOCATION`, which stays the origin the saves are
measured from. Every drivable road point on the island was routed to the Rosendal meadow with
the game's own router, and scored on length, corners the bus cannot take and buildings near.
From the title's own spot the ride was 1.1 km, too short to wake up and talk to the driver.
From Isbladskärret it is 2.1 km and 184 s, with no such corner and no traffic light.

It reaches the meadow from the south, so the grass with the horse is on the door side.

## The horse

The one horse of the garage is loaded as the ride boards and stood at `OPENING_RIDE.horse`,
ahead and a little right of the player set down, so an upright phone has it in view too.

- Getting off a bus used to bring the horse to the stop; it leaves this one in its meadow
  (`horseInMeadowRef`) until it is mounted or summoned.
- The ground there is not loaded when the ride boards. `regroundAfter` now settles an unridden
  horse on each new snapshot's ground, as it does the walker.

## Shipped areas

The deploy plans an area for the ride's start in Nacka's place as the intro's. Every tile was
already in the cache. The map keeps Ryssbergen South, where the ride used to end.

## Trade-offs and things left undone

- The horse stands in the first frame of its one clip, mid-stride.
- A player who gets off early finds the horse still in the meadow, not beside them.
- The deploy precomputes one area more, some 10 MB before compression.
- The bonfire camp is no longer near the ride's end. It is switched off (`CAMP_ENABLED`).

## Verification

Ridden end to end in the built game at the new-game clock, three times: boards by the
meadow, stops at Rosendal after 190 s at dawn, player set down on the grass, horse in view on
a wide screen and an upright phone.

```
pnpm check         # 0 lint errors, types clean, 411 files, 4,682 passed, 3 skipped
playwright @lean   # 11 passed
opening-cinematic, start-screen (first)   # 2 passed
teleport-ground-first   # fails, and fails the same with this change stashed
prefetch-world --offline   # both starts' areas and surfaces planned, no tile missing
```

The full Playwright suite was not run.

## Follow-ups

- `teleport-ground-first.spec.ts` fails on main: see `docs/todo/testing.md`.
