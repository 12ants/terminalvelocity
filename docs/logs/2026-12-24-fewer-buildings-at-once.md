# Fewer buildings at once

Date: 2026-12-24
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Lessen how many buildings are visible at once and make more improvements." Read as: a shorter
sight line for the city by default, then the next cuts to a phone's frame.

## The skyline at 600 m

`RETRO_SKYLINE_DISTANCE` goes from 850 to 600. The buildings themselves are cheap (8-25 thousand
of 200-250 thousand triangles). The gain is what follows them: the fog's density is set by this
distance so that the cut never shows, and the fog culls the ground, roads and landuse behind it.
The roads built ahead shrink with it as well. From the street the view is all but the same, since the
nearest blocks hide the rest; from a height the haze is closer.

The plain look's own distances (450, 1,000 and 1,200 m, the Draw distance setting) are unchanged.
Medium and Far were already the same under the PS2 look.

## Piers behind the fog

Every pier of the roads built was drawn, out to one and a half sight lines, in one instanced
batch that the camera never culls while any of it is in view. Now none past the sight line plus
the most the street layer may lead the player and the way to its next rebuild, so that a player
who turns round never sees a bridge without its piers.

## Lamps with fewer sides

Base 8 to 6 sides, pole 8 to 6 and open, arm 6 to 4 segments, cap 12 to 8, lens 10x6 to 8x5: a
lamp is a third lighter. The rings up the pole stay, since the lamp's light falls off along them.

## Trade-offs and things left undone

- From roofs, bridges and the air the city ends sooner in haze.

## Verification

Software rendering at 35% quality, the builds taking turns, median whole frame:

| Place | Before | After | Buildings | Triangles |
| --- | --- | --- | --- | --- |
| Hornstull, 22:30 | 50.5 ms | 47.2 ms | 970 to 636 | 216k to 189k |
| Södermalm, 14:00 | 44.2 ms | 37.4 ms | 1,539 to 869 | 193k to 152k |
| City, 14:00 | 52.1 ms | 49.7 ms | 1,380 to 811 | 249k to 229k |

No phone reading yet. Photographs at Södermalm by day and Hornstull at night compared.

```
pnpm lint       # 0 errors, 349 warnings
pnpm typecheck  # clean
pnpm test       # 386 files, 4,427 passed, 3 skipped (main merged in)
@lean           # 11 passed (before main was merged in)
```

The full Playwright suite was not run.

## Follow-ups

- Choose the next cut from a phone's speed test report.
