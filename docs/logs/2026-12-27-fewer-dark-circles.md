# Fewer dark circles

**Asked:** "disable the small dark circles beneath the trees and bus stops and make them smaller
for ad-signs and remove them when they are knocked over"

Read as: every tree, those in woods too; and "knocked over" as anything that can be, not the
boards alone.

## What changed

- Trees: `TREES_HAVE_ROOT_SHADE` in `threeWorld.ts` is off, so neither `world:root-shade` nor
  `world:wood-shade` is built. Set it to true to have both back. The ground's slope at each
  tree, which only the patches and the bushes use, is no longer read either.
- Bus shelters are left out of `footShade.ts`.
- An ad board's patch reaches 0.15 m past each pillar (`BOARD_REACH`), from about 0.4.
- `createFootShade` hands back `lift(id)`, which takes away what lies under one prop, uploading
  only those vertices. `extinguishProp` is now `propKnockedOver` and is called for every kind of
  prop, not the lit ones alone; it is remembered over street rebuilds as the lights were.

A tree in a wood now has no shadow of its own at all: the patch had been its whole shadow since
2026-12-26. Trees in parks and along streets keep their real ones.

## Checked

Photos before and after of a wood and a bus shelter (18.1330, 59.3275) and of an ad board at
Hornstull (18.0343, 59.3153), standing and torn loose.
`tsc` clean, ESLint 0 errors, Vitest 4,990 passed and 3 skipped, Playwright `@lean` 12 passed. The
full Playwright suite was not run. Not measured on a phone; there is only less to draw.
