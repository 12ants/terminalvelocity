# Tighten the wide roads

Date: 2026-11-06
Branch: `claude/bold-ptolemy-myu4hc`
Worktree: none (in place)

## Scope

"Tighten the wide roads." The big classes were still runways next to the 8m street off
them: a primary 25 % wider, a motorway carriageway 70 % wider.

## Change

`maplibreProvider.ts`'s width table, in metres:

| class     | was  | now  |
|-----------|------|------|
| motorway  | 13.6 | 11.6 |
| trunk     | 11   | 9    |
| primary   | 10   | 8.8  |
| secondary | 9    | 8.4  |
| tertiary  | 8.5  | 8.2  |
| street    | 8    | 8    |

Streets, service roads, tracks, paths, piers and ramps are unchanged. Ramps were
already capped at 6.5 m or 6 m by `rampWidth`.

The highway paint's lane spacing goes from 4.5 m to 3.75 m, a Swedish motorway lane.
That keeps a motorway at three lanes (floor(11.6 / 3.75) = 3) and a trunk at two, and
neither width sits within 10 cm of a count boundary, where an interpolated width would
make the count flicker. A new test pins both counts and that margin. A second test
pins the street → tertiary → secondary → primary steps at under a metre each.

## What it does to divided roads

Narrower carriageways move each pair of a divided road's kerbs further apart. The
corridor plan fills the gap between them with a median when it is 3 m or less
(`MAX_GROUND_GAP`), and leaves verge otherwise. I checked this against the cached map
for every teleport location. I sampled the kerb gap every 10 m along opposite parallel
one-way carriageways, computed with the old widths and with the new ones:

| gap                         | old    | new    |
|-----------------------------|--------|--------|
| overlap (< -0.8 m)          | 14,975 | 12,401 |
| filled median (-0.8 to 3 m) | 13,876 | 13,815 |
| verge (> 3 m)               | 15,675 | 18,310 |

The number of samples with a filled median is about the same. About 2,600 samples that
used to overlap now get a fill, and about 2,600 that used to get a fill now have a
strip of verge between the carriageways. That is a grass median a few metres wide,
which real divided roads have. `MAX_GROUND_GAP` is left alone, because pavement fills
use it too.

## Verification

```
pnpm check   # 194 files, 2421 passed, 3 skipped
```

I also compared before and after screenshots at Nacka. The camera angle differed
between the two runs, so the comparison is only rough, but the road there is visibly
tighter.
