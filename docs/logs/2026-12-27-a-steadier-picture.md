# A steadier picture

Date: 2026-12-27
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Don't switch performance options so often and keep a little lower to ensure smooth frames",
"optimize the sky and the skyline", "a console warning: line 2433 in index.js", and two of the
further optimizations offered with their trade-offs: a shorter view in the city and less of it
kept in memory.

## What the report said

The speed test of 2026-12-26 22:28 (a laptop, Intel UHD 600) had the quality moving between 40 and
85% in the city by day and 35 and 95% in the woods. Of the 25 ms a picture took the graphics chip
by day, 17 were its corners alone. The browser held up to 925 MB.

## What was done

- **Render budget** (`render/renderBudget.ts`): four levels (100, 70, 50, 35%) for six; up only
  after 15 s with headroom, and after a minute to a level that has been too slow, doubling up to
  eight. With automatic quality off it now steps in under 22 frames a second, was 14, and goes back
  above 28, so a game that the pacer holds at 20 is lowered until it can be held at 30.
- **Shorter view**: `RETRO_SKYLINE_DISTANCE` 450 to 380 m, `RETRO_BUILDING_DISTANCE` 400 to 375.
  The fog, and what it hides of the ground and roads, follows.
- **Sky** (`render/sky.ts`): a box for the sphere, which gives each pixel the same direction; no
  stars or moon worked out by day; below eye level only the fog's colour.
- **Skyline** (`buildings/buildingSkyline.ts`): a wall that is all haze is not worked out.
- **Areas kept** (`worldDataCache.ts`): 4, was 12.
- **The canvas is made without a throwaway context first.** Line 2433 of the build was the post
  pass, whose `postPassSupported` made a second WebGL context at the start and lost it on purpose.
  It was asked only whether the canvas should have antialiasing of its own, for a device with WebGL2
  that cannot draw into half-float; such a device now has none.

## What it gave

| | Before | After |
| --- | --- | --- |
| Sky, triangles | 1,184 | 12 |
| Triangles / draws by day in the city, mean of eight headings | 80 400 / 159 | 67 900 / 141 |
| A picture by day in the city, equal quality, ms, standing / turning | 63.8 / 65.9 | 61.1 / 63.4 |
| Script memory after a clean-up, five areas further on | 336 MB, 45 MB more for each | 258 MB, 10 MB more for each past the fourth |

Software WebGL. Photos at Hornstull's side of the city by day and night look the same, but for the
haze from a height.

## Trade-offs and things left undone

- The skyline stands closer, most of all from a roof or the air.
- A machine at 14 to 22 frames a second is now drawn at a lower quality.
- Going back further than the last few areas loads them again.
- The console warning was not this: see [no frame lost to a shadow](2026-12-27-no-frame-lost-to-a-shadow.md).
- Next: a reversed depth buffer, chosen in the same round, as a pull request of its own.

## Checks

Type-check and lint clean; Vitest 4953 passed, 3 skipped. The `@lean` slice: 12 passed (before the last
merge of main, which brought the menus).
