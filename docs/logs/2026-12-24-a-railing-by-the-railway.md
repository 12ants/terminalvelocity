# A railing by the railway

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 146)
Worktree: none (in place)

## Scope

A count at 40 places had found 2 100 m of deck edge with no railing where another deck begins.
Were they faults?

## What they were

Seven of the longest were photographed. Nearly all are merges: one carriageway runs into another,
the outer edges are railed, and a railing there would stand across the lanes. That is the rule
working.

One kind was a fault. Where a road and a railway lie edge to edge on one bridge (the long one at
-7776,255, and the light rail through Hammarby), the railing's rule took the railway's deck for more
road, and nothing stood between the cars and the trains.

## The rule

A bedded railway's deck is not road carrying on (`threeWorld.ts`), so the railing stands along it,
except within 15 m of where one of the deck's own ways crosses the track
(`createTrackCrossingTest`, `rails/railStyle.ts`). A tram's rails lie in the street and change
nothing. The extra questions are only asked of a railing's foot already found open.

## Verification

Nine of the 40 places gain a railing, 18 to 231 m each, 1 429 m in all (areas overlap, so the same
bridge counts more than once). The other 31 are as they were.

```
pnpm check       # 0 errors, 387 files, 4434 passed, 3 skipped
playwright @lean # 11 passed
```
