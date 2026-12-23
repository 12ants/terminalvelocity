# Water half a metre down, steep peaks, and no shores out at sea

Date: 2026-12-23
Branch: `claude/project-thread-dhfz15` (open)
Worktree: none (in place)

## Scope

1. Slopes steep near the peaks.
2. Water 0.5 m lower than the ground.
3. Remove the shores drawn out at sea.

## Steep peaks

An OSM peak's hill rises as `(1 - away)^3` over a foot ten times its height: 30% just under
the top, 7% halfway, level at the foot. The smoothstep before it was 15% halfway down and
rounded over the summit.

## Water below the ground

`waterSurfaceHeightAtIndexed` is `WATER_DROP` (0.5 m) under the ground instead of 2 cm over
it. A ground that ran on over the lakes would hide them, so the ground and the landuse are cut
open over the water (`terrain/waterOpening.ts`), and `terrain/waterBasin.ts` draws a bank down
to a bed.

- **The opening is cut into 128 m cells first**, and a cell with no shore is known to be all
  water: a triangle is clipped against the few points of its cell, not against a bay's
  thousands. At Gamla stan it is 60 ms once a snapshot, plus 0.1 s a build on the flat plane.
- **The carving is gone.** Real ground used to be lowered node by node under water, which
  pulled the shore down with it for up to a cell inland, and the flat plane was sunk 30 cm.
- **A body swims by the quay's height.** The physics ground runs on over the lakes, now above
  their surface, and read as a deck it kept everyone dry. Only ground clearly above that plane
  is a deck. Pier decks stand as high as before.
- **A car sinks from where it stands**, or it dropped the bank's height in one tick.

## Shores at sea

Three causes, all a border between two map tiles taken for a shore:

- A tunnel cutting that touched a lake threw away which of its edges were tile borders
  (`subtractCutsFromArea`), so every one of them got foam. They are carried over.
- Where the next tile is not loaded, the water ended in a straight shore. Edges along or past
  a tile's own border are seams now.
- On real ground the pieces of one lake took a level each. A strip along Söder Mälarstrand
  stood metres over the rest of Riddarfjärden. Pieces that meet at a seam are level with the
  largest (`terrain/waterLevels.ts`); a river keeps its own level above the lake it falls to.

## Trees without crowns

Found on `main` while re-running the tests: lamps and trees arriving one by one (PR 85) matched
crowns to trees by kind, and PR 87 had just split the crowns by form. Together, spruces, pines
and birches stood as bare trunks. Matched by form now.

## Trade-offs and things left undone

- Streams mapped as lines still lie on the ground, half a metre over the lake at their mouth.
- The drawn bed is flat, 1.2 m down; the one a body wades on shelves.
- The steepest of a peak is more than the bus was tuned to climb.

## Verification

```
eslint .                  # 0 errors, 299 warnings
tsc --noEmit              # clean
vitest run                # 358 files, 4201 passed, 3 skipped, 1 failed: a fixture whose park
                          # was its lake; moved, and its file passes (210)
playwright --grep @lean   # 11 passed
```

Looked at in a browser at Skinnarviksberget and Riddarfjärden on Flat, OSM peaks and Real: no
line across the water, a bank at the quay, 53 m at the top on OSM peaks, no page error. A body
set down in Riddarfjärden floats with its feet at -1.65 m.
