# Roads that merge, level until they have parted

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (merged to `main`)
Worktree: none (in place)

## Scope

The follow-ups of [the footways log](2026-12-22-footways-on-their-bridges.md): the seams where
slip roads leave a bridge, and the bumps where footways leave their street.

## Merging roads

A slip road lies over the edge of the road it leaves for 30 to 80 m after the node they share.
Each has a profile of its own from there. Over the 18 surveyed places, 60 or so such pairs
were 0.3 m or more apart before their kerbs were 5 m apart, some 2 m apart while still
overlapping. Off each other's level they are also two decks (`SAME_LEVEL`), so railings stood
across the lanes at Tegelbacken and by the start.

`roads/mergeLevels.ts` runs after the decks have settled and before the footways are laid on
them. It puts the narrower road at the wider one's height until the kerbs are 5 m apart (twice
`CLOSE_RADIUS`, the widest gap a surface closes), then eases it back to its own.

What was tried and dropped:

- **Easing toward a road on its way to another level.** Followed as far as it went, it left a
  bank where there had been a wall (Gullmarsplan, 4 new banks). A pair more than 2.5 m apart
  anywhere before they part is left alone.
- **No check on the result.** Two of Tegelbacken's ramps got humps of 0.6 m. A move that makes
  a hump over 0.35 m is tried over half the length, then a quarter, and then given up.
- **Pinning the node.** It held the easing to 4% from the first metre and undid a third of the
  gain. Instead a merge whose main road loops back over the node is skipped.

## Footway ends

The easing is rounded over 10 m either way, except where the path has landed or is held.
It takes little off the largest bumps (0.77 to 0.72 m): those are paths that dip about 1.5 m to
a street they cross on its deck, and climb back. Easing at 8% instead of 12% took more
(0.58 m) but made new banks at Essingen.

## Measured

`road:survey`, 18 places:

| | before | after |
| --- | --- | --- |
| ledges (steps under a wheel) | 84 | 73 |
| banks | 14 | 11 |
| warps | 111 | 107 |
| crossings short of clearance | 27 | 26 |
| bumps, junctions off grade, steps, steep, pairs | 89, 11, 0, 25, 21 | the same |

The three seams at the start are gone. Danvik has two new ledges of 0.12 and 0.15 m.

## Verification

```
eslint src tests scripts e2e   # 0 errors
tsc --noEmit -p .              # clean
pnpm test                      # 353 files, 4157 passed, 3 skipped
playwright test --grep @lean   # 11 passed (7.0 min, software WebGL)
pnpm perf:build                # third build 1274 ms before, 1310 ms after, worst slice 14.7 and 9.0 ms
```

The full Playwright suite was not run.

## Follow-ups

In [`docs/todo/elevation.md`](../todo/elevation.md): pairs that part for two levels while they
still overlap, and paths that dip to a street they cross.
