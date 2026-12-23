# Real ground by default, steep peaks, and no shores out at sea

Date: 2026-12-23
Branch: `claude/project-thread-dhfz15` (open)
Worktree: none (in place)

## Scope

1. Slopes steep near the peaks.
2. Water 0.5 m lower than the ground.
3. Remove the shores drawn out at sea.
4. Then, before any of it was merged: real heights the default, and the sea level back.

## Steep peaks

An OSM peak's hill rises as `(1 - away)^3` over a foot ten times its height: 30% just under
the top, 7% halfway, level at the foot. The smoothstep before it was 15% halfway down and
rounded over the summit.

## Real by default, water back up

`DEFAULT_TERRAIN_SETTINGS.elevation` is 1 again, and a Flat stored before revision 9 is read as
Real, once: a browser stores every option whenever one changes, so it cannot be told from the
default. OSM peaks, Gentle and Steep stay.

The water was 0.5 m under the ground for a few hours of this branch and is back at 2 cm over
the level of its shore. What was built for it is kept, since it mends the shore on real ground:

- **The ground is cut open over the water** (`terrain/waterOpening.ts`) with a bank down to a
  bed (`terrain/waterBasin.ts`). It used to be lowered node by node, which pulled the shore down
  with it for up to a cell inland. The flat plane no longer needs sinking either.
- **The opening is cut into 128 m cells first**, and a cell with no shore is known to be all
  water: a triangle is clipped against the few points of its cell, not against a bay's
  thousands. At Gamla stan it is 60 ms once a snapshot, plus 0.1 s a build on the flat plane.
- **Bare ground over a lake no longer keeps a body dry.** The survey carries a quay's height a
  few metres out over the water, where no ground is drawn. Only a road or a deck does.

## Shores at sea

Three causes, all a border between two map tiles taken for a shore:

- A tunnel cutting that touched a lake threw away which of its edges were tile borders
  (`subtractCutsFromArea`), so every one of them got foam. They are carried over.
- Where the next tile is not loaded, the water ended in a straight shore. Edges along or past
  a tile's own border are seams now.
- On real ground the pieces of one lake took a level each. A strip along Söder Mälarstrand
  stood metres over the rest of Riddarfjärden. Pieces that meet at a seam share the lowest of
  their levels (`terrain/waterLevels.ts`): a survey sample is only ever wrong upwards. The
  largest piece's level was tried first and put all of Mälaren at 7.8 m instead of 1. A river
  keeps its own level above the lake it falls to.

## Trees without crowns

Found on `main` while re-running the tests: lamps and trees arriving one by one (PR 85) matched
crowns to trees by kind, and PR 87 had just split the crowns by form. Together, spruces, pines
and birches stood as bare trunks. Matched by form now.

## Trade-offs and things left undone

- The drawn bed is flat, 1.2 m down; the one a body wades on shelves.
- The steepest of a peak is more than the bus was tuned to climb.

## Verification

- Types clean, ESLint 0 errors. Vitest: 4,227 passed, 3 skipped.
- Playwright `@lean` and the flat load-path test: 12 passed.
- In a browser on the default: Riddarfjärden is one sheet at 1 m, and a swimmer floats in it.
