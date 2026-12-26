# What baking the walls would save

Date: 2026-12-26
Branch: `claude/project-thread-4hq4ji`
Worktree: none (in place)

## Scope

leonel chose to bake the building walls next, the dearest layer in
[the earlier timing](2026-12-26-baked-noise-and-tsl.md). Timed part by part before building it.
No code changed.

## What was found

Hornstull at 800x448 in software rendering, the ten-a-second floor (`renderBudget.ts`) switched off
in the test build, medians of 24 frames, a part cut out of the shader at a time:

| Cut out | Day | Night |
| --- | ---: | ---: |
| Nothing | 202 ms | 231 ms |
| Near walls' whole pattern (windows, doors, shops, ornament) | 185 | 212 |
| Near walls' lighting | 192 | 211 |
| Far walls' windows, shops and doors | 196 | |
| All walls' wear | 196 | |

- The windows and all else drawn on the walls are about a tenth of a frame, near and far together.
  A bake cannot save all of that: it puts fetches in its place, and a window's size and place are
  each building's own, so there is no one tile to read.
- The rest of a wall's cost is what every pixel of any surface pays: light, shadow, depth, haze.
  Hidden walls pay it too, as the logarithmic depth buffer turns off the early depth test.
- So the walls are not baked. Half a tenth in software does not pay for blurred windows close to.

## Trade-offs and things left undone

A real graphics chip may weigh this differently. The automatic speed test says what the walls cost
there, not what their pattern does.

## Verification

Documentation only; no tests run.

## Follow-ups

In `docs/todo/performance.md`.
