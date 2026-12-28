# Roundabouts, closed gaps, and a bridge with spikes

Date: 2026-12-28
Branch: `claude/project-thread-h8q931` (PR 277 merged the first part; the spikes in a second)
Worktree: none (in place)

## Scope

1. "nackarondellen is showing some weird artifacts. make sure the rules are foolproof. you decide
   the correct width for sidewalks"
2. "continue to survey and screenshot complex roads and bridges and fix them with solid rules that
   can apply everywhere"
3. "found this glitch artifact on skanstullbron, and before at nackarondellen", with a picture of
   tall tan spikes standing out of the deck.

## The spikes

A way that climbs away from a deck beside it is cut in two (`splitDivergingJob`), each part in a
sheet of its own. `stretchOf` cut the points, heights and spans and left `sidewalks` whole, so each
part's sheet laid the pavement of the entire way. Up to 85 m of it lay where that sheet has no
road, `sheetHeights` answered 0 there, and the deck hung from 40 m down to the bottom of the
world. On the map as it was, 567 corners at Skanstull's south end lay at height 0. Now the
sidewalks are cut with the way, and a point no way reaches takes the nearest one's height.

## Platforms under the street

The strips of paving down Sveavägen and across the streets at Skanstull and Globen were the
tunnelbana's platforms: the tiles leave the layer off most of them. A rule from before took out
those a main road crosses; now any street but a service way counts, a track in a tunnel no longer
saves one, and one over 90 m with no track above ground goes whatever is over it. Measured over
nine places: every platform over 90 m with its track in the open has it within 9 m of its middle,
and the rest have none within 27 m.

## The hill at Gröndal

Essingeleden's viaduct is one bridge way through to its far end, and goes 4 m under a hill on the
way. Only dug roads were planned as cuttings. A bridge more than 0.3 m under the ground anywhere
is now planned as one too; in six places looked at, those two carriageways are the only ones.

## Roundabouts, gaps and widths

The rules are in [road-rules.md](../progress/road-rules.md). Sidewalks went from 7.2, 10 and 4.2 m to
3.5, 4.5 and 2.5 m, which is what a street here has, and a bridge's from 2 to 2.5 m.

## Trade-offs and things left undone

- PR 277 was merged before the tests below were run on it.
- Two small railed holes stand in the road west of Gullmarsplan's roundabout (local -5436, 1121):
  they lie between two sheets, and only a hole inside one is paved.
- Not timed on a phone.

## Verification

```
pnpm typecheck          # clean
eslint, changed files   # 0 errors
vitest run              # 480 files: 5293 passed, 3 skipped, 2 failed on the old sidewalk widths
vitest run roads, props, providers, after correcting those two and adding the new tests
                        # 103 files, 1240 passed
playwright --grep @lean # 13 passed, in two shards
```

The new test for the spikes fails on the code before it (a deck's lowest point at 0). Photographs
before and after at Skanstullsbron, Sveavägen, Stadsgården, Gröndal, Nackarondellen and Slussen.
