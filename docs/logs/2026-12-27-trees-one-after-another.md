# Trees one after another, and no bushes

**Asked:** "load in trees more sequentially and disable forest foliage for now"

Forest foliage is read as the bushes between the trunks. The trees all stay, the young ones too.

## What changed

- The far trees, which are what a wood first comes in as, fill in outwards at 90 m/s, from 300.
- One frame moves their arrival on by a tenth of a second at the most
  (`propCellLayer.arrivalStep`). A world going in is long frames, and all that fell due during
  one came in at once: this, more than the pace, is why a wood was there in a blink.
- They are gathered every third frame while coming in, from every sixth.
- `WOODS_HAVE_BUSHES` in `threeWorld.ts` is off: bushes are neither placed nor drawn. Set it to
  true to have them back.

## Checked

A jump to Djurgården (18.1145, 59.3259), counting the trees drawn each frame:

| | Steps | Biggest step | Nearly all in after |
| --- | --- | --- | --- |
| Before | 4 | 1,347 trees | 1.3 s |
| After | 35 | 131 trees | 5.9 s |

The trade-off is the last column: the woods in the haze are bare for some seconds longer after
a jump or a load. `tsc` clean, ESLint 0 errors, Vitest 4,951 passed and 3 skipped, Playwright
`@lean` 12 passed. The full Playwright suite was not run. Not measured on a phone.
