# A slider for the grass

Date: 2026-12-27
Branch: `claude/project-thread-0tvsnc` (merged to `main`)
Worktree: none (in place)

## Scope

leonel, 2026-12-27: "add a slider to the grass settings". I read it as one slider for its size, as
size is what the day before it went back and forth on (`2026-12-27-grass-that-costs-what-is-seen.md`).

## What changed

- **Grass size**, 50 % to 300 %, under the Grass switch in Settings > Graphics, and off with it
  (`RenderOptions.grassSize`). 100 % is the grass as it was. 300 % is 4.2 m out and some 21 cm
  tall, about what leonel saw before choosing it smaller. A stored payload without it reads as 100 %.
- The circle, the blades and the ground between them grow together (`GrassPatches.setSize`,
  `uGrassSize`), so about as many tufts are drawn at any size. Reach alone at the same density
  would have been nine times as many at 300 %.
- Past 150 % a patch asks the ground twice as closely, or its blades would stand out over a kerb.
- Dragging it rebuilds nothing. Every other render option rebuilds the world; the runtime hands
  this one to the grass alone (`applyGrassSize`), as it does the post effects.

## Verification

In the browser at Djurgarden: 1,764, 1,271, 1,050 and 983 tufts drawn at 50, 100, 200 and 300 %,
with the ground, landuse and road meshes the same objects throughout. The slider was dragged on
a Pixel 7 screen as well.

`pnpm check` with main (PR 252) merged in: ESLint 0 errors, types clean, Vitest 5,120 passed and
3 skipped. Playwright `@lean`: 12 passed, before that merge. The full Playwright suite was not run.

Not timed on a phone.
