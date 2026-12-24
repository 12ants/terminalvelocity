# Gullmarsplan on its hill

Date: 2026-12-24
Branch: `claude/project-thread-pmav01` (merged to `main`, PR 130)
Worktree: a scratch one for the surveys, removed

## Scope

Gullmarsplan was the weakest of the 40 surveyed places: four levels of road on a hill, with 24
of the 42 ledges along a deck. Six faults, each fixed as a rule and not for the place.

## What was wrong, and the rule

- **A wall across both lanes of the upper bridge**, 1.3 m high. `levelPairedDecks` raises a deck
  at a fork along a straight line, and put it at the clearance over whatever is under it just
  where that was asked for: a box. It now ramps up to each clearance at the road grade, or at
  what it dips by where something passes over it too near for that.
- **Lanes 0.8 m apart at a joint.** Decks that met before the raise came up by different
  amounts. The lower come up to the highest, eased out over 24 m or more.
- **The motorway up to 3.6 m over the ground for 200 m.** It had been lifted to meet a bridge
  that `lowerOverliftedRoadsJob` then let down. A ground road lifted over 3 m that joins such a
  bridge comes down with it, right onto the ground. One lifted less is a ramp's foot: letting
  every joined road down made Hammarby and Tegelbacken worse.
- **Lumps kept from the hill.** A road was let down by a rounded amount, so it kept each lump of
  the line it came from. Well inside the lowering it is laid on the new line, never under what
  it has to clear.
- **A wall between lanes that part, or land apart.** Two roads that part for different levels are
  level while one overlaps the other (`mergeLevels.ts`; they were left alone altogether). Where
  one carriageway is on the ground and its twin beside it is not, the twin comes down to it
  (`pairedApproaches.ts`). A road passing under a merge no longer holds it.
- **A slab 8 m deep beside the road.** Lowered, the ramp touches the ground for 9 m, and got a
  pavement for just that far. A stretch of pavement shorter than 1.5 times its width that
  reaches neither end of its road is left out (`surfaceWays.ts`): 21 at the 40 places.

## Trade-offs and things left undone

- Two more warped spots than before (58 to 60), both on decks that now part more gently.
- Short streets west of the roundabout are still 12 to 13 in 100: the hill is that steep.
- Laying a raised deck on the convex line over all it clears was tried first. It broke decks that
  must dip under another, and left a kerb between the lanes.

## Verification

Forty places as played, before and after:

| | Before | After |
|---|---|---|
| Ledges along a deck | 42 | 27 |
| Banked across | 7 | 4 |
| Steps, too steep | 3, 8 | 2, 6 |
| Jolts, leans | 171, 174 | 151, 166 |
| Warps, bumps | 58, 66 | 60, 67 |

The four passes take as long as before: 75 ms a place, 73 and 78 after in two runs, over eight
of the largest places, and the longest slice of each is unchanged.

```
pnpm check       # 0 errors, 382 files, 4402 passed, 3 skipped
playwright @lean # 11 passed
```
