# Trees at once, and further out

**Asked:** "load in trees as fast and far out as possible no need to do one by one"

Replaces the turns of [one tree at a time](2026-12-27-one-tree-at-a-time.md) from the same day.

## What changed

- A cell of trees is there whole the moment it is built. `turnOf`, `turnShare` and what they
  needed are gone, and only the lamps still come in along a front (`propArrivals.ts`).
- Trees no longer dissolve in (`revealFade.ts`): 1.2 s of dither was 1.2 s later.
- The far trees' cells are always built first, ahead of the lamps and the near trees. They stand
  in for the near ones right up to the player.
- Trees are counted to 60,000 on every quality, from 4,500 to 15,000 (`RENDER_QUALITY`). They are
  spent nearest first, so in solid forest the count was the reach: at the lowest automatic
  quality on Balanced some 325 m round where the world was last built, which a driver can be
  520 m from. It now fills the 840 m that are planted.
- The far trees' gather skips a cell that is out of view whole, instead of asking tree by tree.

How far one sees them is the haze, which is unchanged: Draw distance and Haze in the settings.

## Measured

In software rendering, not on a phone.

- Jump to a wood, from the jump to half and to 95% of its trees: Nacka (18.1840, 59.3040) 18.4 and
  21.2 s before, 3.2 and 3.3 s now; Djurgården (18.1145, 59.3259) 19.5 and 24.6 s before, 4.5 s
  now. What is left is loading the map and planting.
- The higher count alone, on a processor slowed four times: trees after the Nacka jump 6.6 to 6.9 s
  against 5.5 to 6.8 s, two runs each. Turning round in the dense wood at 18.1400, 59.2850 a middle
  frame took 39 and 40 ms against 35 and 37 ms.

## Checked

`tsc` clean, ESLint 0 errors, Vitest 5,205 passed and 3 skipped, Playwright `@lean` 13 passed.
`pnpm check`'s three were run again after a last merge of main. The full Playwright suite was not run.
