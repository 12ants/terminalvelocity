# One tree at a time

**Asked:** "trees still render in a lot at once, do one at the time"

## What was wrong

Trees came in by the clock. However slowly it was set, a frame brought all that had fallen due
since the last: up to 85 after a jump, and as many as a slow frame was long.

## What changed

- Trees take turns by the frame (`turnOf` and `turnShare` in `propCellLayer.ts`). Of those one
  would see come, a frame brings in one, the nearest first. Past 150 m, where they are small and
  half in the haze, it brings four (`ONE_BY_ONE_METERS`, `FAR_TURN_SHARE` in `threeWorld.ts`).
- One nobody would see come takes no turn: beside the view, past the fog, left out of the far
  woods, or before the world is first drawn. On a drive that is nearly all of them, since new
  ground comes in past the fog.
- A near tree waits for its far one and takes over from it unseen.
- The shadow map no longer waits for the last tree before the lamps are drawn into it.

This is the one arrival that is not a function of the animation clock, on purpose: the clock is
what brought them in crowds. `farArrivalPace` and `arrivalStep` are gone.

## Checked

- A test draws every frame while a wood comes in and the near trees take over: never more than
  one new tree within 150 m, never more than four in all, none lost and none drawn twice.
- A jump to Djurgården (18.1145, 59.3259) at some 30 frames a second: the wood is whole after
  about 21 s, from 2.4 s. One a frame all the way took about 44 s. This is the trade-off.
- Moving at 30 m/s for 30 s from 18.1100, 59.3265: as many trees stand as before from the first
  seconds on, so a drive does not outrun them.
- `tsc` clean, ESLint 0 errors, Vitest 5,135 passed and 3 skipped, Playwright `@lean` 12 passed.
  `pnpm check`'s three were run again after a last merge of main. The full Playwright suite was
  not run. Not measured on a phone.
