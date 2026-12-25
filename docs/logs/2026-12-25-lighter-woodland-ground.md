# Lighter ground in the woods

Date: 2026-12-25
Branch: `claude/project-thread-5ezg8p`
Worktree: none (in place)

## Scope

"continue", after woods went over to the simplest trees: their bushes and root shade were by then
heavier than the trees.

## What changed (`treeMeshes.ts`)

- A bush is two young spruces in 8 triangles, from three in 12, with its feet deeper in the
  ground. With three sides each (6) they looked like stones hung in the air.
- The shade at a tree's roots is one fan of 6 triangles, from 18. Its middle ring lay within a few
  hundredths of the straight line between the bark and the edge, so it looks the same.

## Verification

Djurgarden, 18.1330, 59.3275, 13:00, software rendering, 35% automatic quality. Along the road the
whole frame went from 215k triangles to 211k, and the same view varies by some 10k between runs
with what else is about, so the saving is known a piece at a time (12 a tree, 4 a bush) rather than
measured a frame. Frame times did not change beyond the noise. Not timed on leonel's phone.

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 426 files, 4791 passed, 3 skipped
playwright @lean  # 12 passed
```

The full Playwright suite was not run.
