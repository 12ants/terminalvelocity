# The view behind the title stands still

Date: 2026-12-26
Branch: `claude/project-thread-fsymgo`
Worktree: none (in place)

## Scope

"behind the intro menu the camera moves from one location to another. make sure it stays on
only one location".

## What moved it

Logged in a build: the camera began at the origin in Nacka and eased the 2.5 km to the start on
Djurgården while the world was going up behind the menu, 40 s of it under software WebGL.
Then, as the player was placed, it eased again from the car's boom to the walker's. A saved
cinematic camera also cut from shot to shot behind the menu.

## One view

Until the player is placed, and for as long as the title is up (`setTitleShown`), the camera is
put on the walker's chase view at the start every frame, never eased, whatever camera is saved.
The saved one takes over when the title is left. A loaded save's first view stands at its place
from the first frame the same way.

## A spec that had stopped passing

`e2e/stamina-save.spec.ts` waited for an item near the start. Items were made very rare on
2026-12-24 and none is near it, so the spec now starts beside one on Södermalm.

## Verification

In a production build, with chase and with cinematic saved: the same position and direction from
the first frame to 45 s. `e2e/start-screen.spec.ts` checks that the view is at the player
as soon as the title's world is up.

```
pnpm lint        # 0 errors
pnpm typecheck   # clean
pnpm test        # 433 files, 4848 passed, 3 skipped
playwright @lean, plus the opening, start-screen, load and save specs   # 18 passed
```

## Follow-ups

None.
