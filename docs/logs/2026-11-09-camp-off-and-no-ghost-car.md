# Camp switched off, and no invisible car before one is summoned

Date: 2026-11-09
Branch: `claude/nifty-tesla-7ugf5b` (open)
Worktree: none (in place)

## Scope

1. "Disable bonfire camp."
2. "The car is spawning, but just the physics wireframe on game start and bus exit."

Asked and answered before building: the camp goes with its story beat; the car is absent,
body and all, until it is summoned.

## The camp

`CAMP_ENABLED` in `src/game/features.ts`, beside `CAR_ENABLED` and `HORSE_ENABLED`. Off,
the runtime builds no camp, so `campRef` stays null and everything that asks it (the LISTEN
prompt, `E` at the fire, the per-frame flicker, disposal) already has nothing to do. The
story place `ryssbergen-camp` is left out of `App.tsx`'s place table, and the story engine
never fires a `near-place` trigger whose place does not resolve, so "Listen at the
bonfire" and the beats behind its flag stay unreached. The opening ride's route and
destination are unchanged.

## The car

With `CAR_ENABLED` false the car's model is hidden until the CAR button summons it, but its
chassis and raycast vehicle were added to the physics world at mount, and the bus's
set-down moves the hidden car beside the stop. So a solid, invisible car stood at the origin
and then beside every stop, and the physics wireframe was the only thing that showed it.
The chassis and vehicle now join the physics world in `applySpawnCar`, the first time the
car is summoned, and the wireframe leaves the car out until then. The vehicle object itself
still exists from mount: the frame loop pins it to the hidden model and runs the physics
step inside the same block.

## Verification

```
pnpm typecheck   # clean
pnpm lint        # clean (the touched files)
vitest tests/App.test.tsx tests/story tests/game tests/ui   # 88 files, 1001 passed, 3 skipped
```

Not seen in a browser: neither has an e2e spec, and the full suite wants asking first.
