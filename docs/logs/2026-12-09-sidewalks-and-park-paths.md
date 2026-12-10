# Park paths come down off a ramp sooner; sidewalks stay with their street

Date: 2026-12-09
Branch: `claude/path-ramps-179679119822724` (open)
Worktree: none (in place)

## Scope

Continuing the Västerbron north item in `docs/todo/streets-and-night.md` (plain ways
crossing at two heights off the ground). Chosen from four next steps: tell a street's
sidewalk from a park path, so the ramp's lift spreads along the first and not the second.

## A steeper grade for every path: tried, reverted

The ramp's lift spreads through shared nodes into every path that joins it, and comes down
along each at the road grade, 6%. A 2.5 m lift therefore holds a path off the lawn for 40 m,
and that path lifts the next one it joins. As a first try, every path got 12% (no change
to carriageways). Round Västerbron north (600 m):

| | main | all paths 12% | sidewalks kept at 6% |
| --- | --- | --- | --- |
| path over 0.5 m up | 1,867 m | 1,014 m | 1,362 m |
| over 1.5 m up | 611 m | 315 m | 475 m |
| plain crossings 0.3 to 4.9 m apart | 11 | 11 | 10 |

All paths at 12% halved the lifted path. But the screenshots showed the sidewalks, which
are mapped as their own ways beside the raised approach, dropping away from it. That bared
the road's side and left a notch where they parted.

## Telling a sidewalk from the geometry

The tiles carry no `footway=sidewalk`. `runsBesideCarriageway` (`roads/sidewalkWays.ts`)
counts a path as a sidewalk when, for 60% of its length, it lies within 6 m of a
carriageway's kerb and turns no more than 30 degrees from it. It is tested at a point every
4 m, weighted by length, so how densely the path was mapped does not change the answer.
The 60% leaves room for a sidewalk turning the corner at each end of its block. The profile
builder asks it once per path, and only of the roads a ramp or a dig reaches (`gradeOf`).
A sidewalk keeps the road grade; any other path gets `PATH_ELEVATION_MAX_SLOPE` (12%).
Carriageways and the bridge's own deck lift (`bridgeDeckLift`) are unchanged.

With that, the sidewalks track the raised road as on main, and the park paths come down
at 12%. The worst crossing, 2.5 m between footway 45188260 and road 13000, is gone.

## Trade-offs and things left undone

- **The crossings themselves are not fixed.** Ten plain crossings round Västerbron north
  are still 0.3 to 2.5 m apart; the todo keeps them.
- **The test is one pass with no yield in it.** At first it tested every point of a path
  against every road in the quarter-kilometre grid cells round it, and the bench's worst
  slice went from 16–28 ms to 41–46 ms. Boxes grown by each carriageway's reach now reject
  most of them first. The worst slice is 13–28 ms against main's 16–28 ms, and build times
  match (`pnpm perf:build`, Nacka: 2,805 / 2,149 / 2,257 ms against 2,972 / 2,385 /
  1,970 ms).
- **At Nacka** the lifted length moved from 1,847 m to 1,933 m, and six views of the
  interchange differ in under 1% of pixels. A path's cap erodes at its own grade too, so a
  steeper path dug under something climbs out of it sooner.
- **A path that curls back along a street**, as some park paths do, counts as a sidewalk.

## Verification

```
pnpm check      # lint, typecheck, Vitest: 319 files, 3731 passed, 3 skipped
pnpm test:lean  # the same, and the @lean slice: 10 passed
pnpm perf:build # as above
```

New tests:
- `tests/world/roads/sidewalkWays.test.ts`: along the kerb, turning in at the ends, across,
  too far off, along for a short way, nothing near.
- In `roadElevationProfile.test.ts`: off a bridge's approach, a park path comes down
  steeper than 1.5 times the road grade and is on the lawn by where 12% runs out, while a
  sidewalk stays at the road grade. Its 0.061 against 0.06 is the 2 m samples the bend
  rounding adds round its corner vertex.

In the browser (dev server, `?dev=1`, real ground):
- The Västerbron counts above, and three views of it against main and against all paths
  at 12%.
- Six views of the Nacka interchange against main.

## Follow-ups

- The remaining ten plain crossings at Västerbron north (in `docs/todo/streets-and-night.md`).
