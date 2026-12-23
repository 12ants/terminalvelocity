# Roads that carry on into each other as one road

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Survey more places and more connections between roads, and write rules that hold everywhere
and make the roads feel like one network. No fix here is for a place.

Surveyed: the 18 places of before and 29 more, all from the committed tiles. Counted at every
node where one carriageway carries on into another: 286 where the width jumps, 298 where the
grade breaks by more than 4 in 100.

## A road draws in from a wider one (`roads/widthTapers.ts`)

The narrower of two ways that carry on into each other within 30 degrees starts at the
wider one's half-width and draws in at 1 in 12. Its edge lines and sidewalk follow. The
surface lays it as one stretch with a second half-width at its end (`endHalfWidth`): nested
strips of constant width were tried first and left a ripple down both kerbs. Bridges and
tunnels keep their width, since their parapets and walls stand along it, and a slip road
beside a wider way going the same way is left alone.

## A scrap of a gap in a deck is paved (`bridgeDecks.ts`)

By the ground's own measure of a scrap (`ISLAND`), where the rim is within 0.8 m of level.
Of eight such holes in the surveyed places five are paved; the other three are between ways
over a metre apart, where the paving would be a bank.

## The grade bends through a curve at a joint (`roundJointsJob`)

Each way was rounded with its own ends held, which left the bend between two of them in one
line across the road. It is rounded now as the bends along one way are, over 8 m either side,
where exactly two ways meet end to end. Nodes along either way hold.

Not at a tube's mouth: rounding that dip raises the tube's floor, which is headroom. It was
tried, and failed the tests that hold a tube's depth and a dig's steepest grade.

## A way has no say past its end (`sheetHeights`)

A sheet's height is a blend of its ways' heights, and a way was held level past its end with
all of its weight. A ramp falling away from a joint stood up to 10 cm over its profile there.
It went unseen until the joints were curved: with more points to lay, the deck showed it, and
the asphalt covered the lane lines behind a motorway bridge at Sickla. A way now goes on at
its own grade past its end and its say fades out over 4 m.

Paint on a road with heights of its own is also laid on the drawn face within 8 cm, since a
deck is fitted to its heights within 5 cm and paint stands 8 mm over them.

## What moved

| | before | after |
| --- | --- | --- |
| Raised joints whose grade breaks by over 5 in 100 (39 places) | 157 | 32 |
| Paint points under the asphalt (start, Sickla, Slussen, Gullmarsplan) | 3543 | 2375 |
| Ledges / banks, the 18 places | 73 / 11 | 68 / 8 |
| Ledges / banks, the 29 new places | 23 / 10 | 23 / 10 |
| Ledges / banks, the 18 places in the flat world | 65 / 16 | 53 / 11 |

`perf:build`'s third build: 1363 ms before, 1350 ms after.

## Trade-offs and things left undone

- Tunnel mouths still bend in one line (169 dug joints over 5 in 100, from 173).
- Marieberg gained four banks: two decks that overlap about a metre apart in height came just
  within reach of being joined when a crest was lowered 13 cm.
- Warps in the 18 places went from 107 to 109.
- Most paint still under asphalt is where two decks overlap at different heights.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 355 files, 4185 passed, 3 skipped
playwright @lean # 11 passed (6.6 min), before merging main's PRs 85 and 87
```

## Follow-ups

- Tunnel mouths and overlapping decks: `docs/todo/elevation.md`.
