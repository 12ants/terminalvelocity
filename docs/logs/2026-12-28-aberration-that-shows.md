# Chromatic aberration shows on a slow device

Date: 2026-12-28
Branch: `claude/project-thread-x2o7no`
Worktree: none (in place)

## Scope

leonel, 2026-12-28: "chromatic abberation does not work".

## Cause

`budgetedPostPass` switched the aberration off at any render budget under full. With automatic
quality off, the budget is still a floor that drops when the game cannot hold about twenty frames a
second, so a phone sits at 35 to 70 % and drew no aberration, whatever its slider said. Counted in
the browser with the slider at 500 % and the budget at 35 %: the lens pass was drawn 0 times in five
seconds before, 147 times after.

## What changed

The budget never takes the aberration away. Bloom is still given up at a scale of 0.7 and below,
and MSAA still becomes FXAA there. The setting's explanation says so.

## Trade-offs and things left undone

- A slow device pays for the pass again, about 5 % of a frame when it was measured in software.
  Not timed on a phone. The slider at Off, or the Performance tier, saves it.
- At 100 % the fringes are under a pixel wide over most of a small, low-resolution phone picture, so
  they hardly show. The strength was left as it was made.
- The bloom slider still does nothing at a scale of 0.7 and below, for the same reason.

## Verification

`pnpm check`: ESLint 0 errors, types clean, Vitest 5,284 passed and 3 skipped. Playwright `@lean`: 13
passed. Photographed at a phone's size with the slider at 100 and 500 %. The full suite was not run.
