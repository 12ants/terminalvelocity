# Knocked over props go after ten seconds

Date: 2026-12-27
Branch: `claude/project-thread-np5vja` (open)
Worktree: none (in place)

## Scope

leonel: "remove knocked over props after 10 seconds". They used to lie there for the session.

## How they go

`propLayer.ts` notes when each prop is struck loose, on the simulation's clock, so the ten
seconds hold still while the game is paused. After them its bodies leave the physics and its
instances are drawn at no size, where it stood. An instance cannot be taken out of its batch
without moving the others' places, which the props are known by.

- It shrinks over the last 0.4 s, rather than blinking out.
- All of it goes, the base a broken lamp leaves standing included.
- It does not come back in a rebuilt street or on driving back, only in a new session.
- What sleeps within 8 m is woken, or a thing lying on the one removed would hang in the air.
- A felled tree is also left out of the far trees, or it would stand there again from 120 m off.

## Trade-offs

A knocked out bridge railing leaves an open gap, now with nothing lying by it.

## Verification

```
pnpm check                          # 0 errors, 450 files, 5017 tests passed, 3 skipped
playwright test --grep @lean        # 12 passed (before the last merge of main)
```
