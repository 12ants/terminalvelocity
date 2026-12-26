# The small round shadow only with shadows off

Date: 2026-12-26
Branch: `claude/project-thread-rka212` (open)
Worktree: none (in place)

## Scope

"Only render the small shadow right under the player if settings are set to no shadow."

## What changed

[The shadow from the feet](2026-12-24-shadows-from-the-feet.md) darkened a round patch at the
feet along with each lamp's or sign's shadow. That patch is out of it.

With Shadows at Off the player has that round one and no other (`createContactShadow`), by day
as well as by night: read as "this instead of a shadow", and by day nothing else says where the
body stands. The lamps' and signs' shadows, which used to be drawn at night even at Off, are
not. It stays on the ground under a jump and is gone 3 m up.

It belongs to the world and not to a street layer, since it needs no lamp and the street layer
is replaced as the player goes.

## Trade-offs and things left undone

- A car's or the bus's is a round patch mostly hidden under it.

## Verification

Photographed at 18.0440, 59.3180 at 13:00 and 23:00 with Shadows at Off and at Baked.

```
eslint .             # 0 errors
tsc --noEmit         # clean
vitest run           # 439 files, 4897 passed, 5 failed, 3 skipped
  the 5 counted what is in the scene; the shadow now goes in when first needed, and
  threeWorld and lightShadows pass: 234
playwright @lean     # 12 passed
```

The full e2e suite was not run.
