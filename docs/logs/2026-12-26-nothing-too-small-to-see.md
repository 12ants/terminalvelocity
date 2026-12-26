# Nothing drawn that is too small to see

Date: 2026-12-26
Branch: `claude/project-thread-xwhsd5`
Worktree: none (in place)

## Scope

"Do optimizations where possible." The laptop's report (Intel UHD 600) said that 24.6 of the
45 ms of a city picture by day went to corners alone, so triangles came first. They were counted
at the place of the report, 18.0645, 59.3357, over eight headings, 1300 x 731.

## What was found, and done

- **Two in three triangles in view were over 200 m away**, and most of those covered under a
  tenth of a pixel. `render/viewRuns.ts` now leaves out runs of triangles that are thinner than
  a quarter of a pixel at their distance (`userData.viewDetail`): all of the road paint and the
  rails, and of a pavement what stands upright, the kerb's side. The reach follows the picture's
  lines, so a sharper picture draws them further off: paint to about 230 m under the PS2 look.
- **Four in ten landuse triangles had no area.** With the relief off a lawn lies flush, but its
  banks were still built, as walls of no height (`terrain/terrainGeometry.ts`). On real ground
  they were cut along the elevation grid as well, so more of them.
- **A traffic light was 1 344 triangles**, for corners rounded by a few centimetres. Now fewer
  steps to every curve (`roads/trafficLightMeshes.ts`).

## What it gave

| | Before | After |
| --- | --- | --- |
| Triangles a picture, city by day (first two) | 178 400 | 138 500 |
| Standing, ms | 82.9 | 81.0 |
| Turning, ms | 77.2 | 72.7 |

Software WebGL spends its time on pixels, so its times move little; a graphics chip like the
laptop's spends half of a city day on corners. Photos of old and new look the same.

## Left

- The sandbox has no elevation tiles, and real ground has about twice the triangles: not counted.
- What is far and flat is still drawn whole: road surfaces and pavements past 200 m, about
  25 000 triangles, need a coarser version.
- Instanced rows (lamps, railings, piers) are not cut by size.

## Checks

Type-check and lint clean; Vitest 4914 passed, 3 skipped. The `@lean` slice: 12 passed.
