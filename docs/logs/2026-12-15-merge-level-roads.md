# Roads are joined only where their heights line up

Date: 2026-12-15
Branch: `claude/merge-level-roads` (open)
Worktree: none (in place)

## Scope

"Only merge roads when the heights line up." Asked: bridge deck sheets, junction seams and
the ground road surface, within 0.3 m (a kerb's height).

## What changed

- **Deck sheets** (`bridgeDecks.ts`): `SAME_LEVEL` 2 m → 0.3 m. Two bridge ways are one
  sheet only where they stand within 0.3 m of each other. Further apart, each is a deck of
  its own, rather than a sheet that tilted across its width between them.
- **Junction seams** (`roadElevationProfile.ts`): `SEAM_CLOSE_METERS` 1.5 m → 0.3 m. Ways
  meeting at a node are brought to one height only when they are already within 0.3 m;
  more than that and they're left as they are, rather than one being raised and eased back.
- **Ground road surface**: no change. `surfaceWays.ts` gives the surface only the
  stretches of a road within `GRADE_TOLERANCE` (5 cm) of the ground, so everything it joins
  already lines up.
- The road survey counts a warp only within the new `SAME_LEVEL`.

## Numbers

All 155 places, against `main`:

| | main | this branch |
|---|---|---|
| steps | 0 | 3 |
| steep / short / off grade | 65 / 84 / 47 | 65 / 84 / 47 |
| bumps | 312 | 312 |
| warps | 1381 | 308 |

The three steps are all at Roslagstull (0.7 m at -6553,-4834, and 0.4 m twice at
-6815,-4705), the seams the 1.5 m closing was written for: a slip road coming out of its
cutting meets the ramp bridge it runs onto under the bridge's end. They're now left apart,
as asked. The warps fall because ways between 0.3 and 2 m apart are no longer blended.

## Trade-offs and things left undone

- Where a bridge's two carriageways stand more than 0.3 m apart, they're now two decks,
  each with its own parapets, and the gap between them is open. Not looked at in the
  renderer.
- The three Roslagstull joints are steps a car will hit.

## Verification

```
pnpm test:lean          # check (lint, tsc, Vitest) + @lean slice: 11 passed (7.4m)
pnpm road:survey all    # the table above
```
