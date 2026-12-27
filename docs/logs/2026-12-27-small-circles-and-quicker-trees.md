# Small circles under trees, and quicker trees

**Asked:** "bring back the small circles under the trees but make it smaller and load in trees
faster and in smaller batches"

Read as trees only, forests too: bus stops stay without.

## What changed

- `TREES_HAVE_ROOT_SHADE` is on again. The patches are about half as wide as they were: at most
  0.95 m past the trunk, 1.25 m in a wood, where they are also drawn out away from the sun far
  less, and so read as circles.
- A tree knocked over loses its circle (`liftRootShade`), as lamps and boards do.
- The far trees arrive by the ground covered, not at one speed (`farArrivalPace`): a front at
  one speed brings few trees near the player and hundreds further off, so the same largest
  batch now has them all in sooner. One frame moves it on by a twentieth of a second at most.
- They are added each frame, from every third. `farTrees.ts` goes through and uploads only
  those just come, where it did every tree in reach each time.

## Checked

A jump to Djurgården (18.1145, 59.3259), counting the trees drawn each frame:

| | Batches | Biggest | Nearly all in after |
| --- | --- | --- | --- |
| Before | 30 | 163 trees | 5.3 s |
| After | 47 | 89 trees | 2.4 s |

Photographed at the edge of a wood (18.1330, 59.3275). `tsc` clean, ESLint 0 errors, Vitest 5,068
passed and 3 skipped, Playwright `@lean` 12 passed, all before the last merge of main (PR 242),
after which `pnpm check` was run again. The full Playwright suite was not run. Not measured on a
phone.
