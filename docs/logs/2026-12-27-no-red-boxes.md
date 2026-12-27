# The red boxes are gone

Date: 2026-12-27
Branch: `claude/project-thread-rk52zt` (merged to `main`)
Worktree: none (in place)

## Scope

leonel: "remove the red box enemies". The bearmen were not named, so they stay.

## What changed

The `box` kind is out of `enemies.ts`, with its spawns, its instanced mesh (one draw call and one
shadow caster fewer) and the numbers the shared table copied from it. Where the night has nobody of
its own, only bearmen come, two at most as before. A bearman used to be three spawns in ten, one
every seven seconds or so; that pace is now `bearmanSpawnInterval`, or a dead one would have been
replaced in two.

## Trade-offs and things left undone

By day and on ordinary streets there are now at most two enemies, where there were eight.

## Verification

```
pnpm lint            # 0 errors, 476 warnings
pnpm typecheck       # clean
pnpm test            # 479 files, 5284 passed, 3 skipped
playwright @lean     # 13 passed
```

## Follow-ups

None.
