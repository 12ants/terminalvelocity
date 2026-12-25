# Forest trees stay solid

Date: 2026-12-25
Branch: `claude/project-thread-5ezg8p`
Worktree: none (in place)

## Scope

"The super low lod forests dither away when approaching them. Don't do that, but give the trunks
instead."

## Cause

From afar a wood's round trees were a model of their own, `stand`: closed down to the ground, with
no trunk. At the edge of the near trees (96 to 128 m) each dissolved, in dots, into the trunked
model used near the player.

## What changed (`treeMeshes.ts`)

- One model a shape (cone, round, high), trunk and all, on both sides of that edge. The two sides
  draw complementary pixels of the same thing, so the change cannot be seen. A test holds the two
  to the same geometry, place and colour.
- A wood's near trees take no shadows, as the far ones take none: shaded parts still broke out in
  dots. They still cast them.
- Far trees outside woods use the same models: spruces have gained a trunk, and round crowns are a
  little narrower below.

## Trade-offs and things left undone

- A far tree is 8 or 12 triangles, from 5 or 9 in a wood.
- Trees in a wood are no longer darker in each other's shade.
- Bushes and root shade still dissolve in at the same edge, and so do the detailed trees of parks
  and streets, which are another model from afar.

## Verification

Photographed at the edge in Nacka (player at 18.1840, 59.3040, camera 85 m out), before and after.

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 431 files, 4831 passed, 3 skipped
playwright @lean  # 12 passed
```

The first six browser tests ran before the last merge of main (PR 189), the rest after it. The full
Playwright suite was not run.
