# The lit "no" boards collide, and light the bodies passing them

Date: 2026-11-09
Branch: `claude/nifty-tesla-7ugf5b` (open)
Worktree: none (in place)

## Scope

1. "Give the nosigns a hitbox."
2. "The nosigns light should affect the boxman and the vehicles."

Asked before building: the hitbox is knockable like a lamp's; the light shares the four
real lamp lights rather than adding lights of its own, and is strong.

## Hitbox

Each board is a physics prop of a new kind, `no-sign` (`propProfiles.ts`): two pillar
colliders and the panel between them, read from `NO_SIGN_SHAPE`, which the drawing reads
too. The panel collider is 8 cm either side of its centre, the shelter walls' figure, not
the frame's 7.5 cm, so a car at speed cannot pass through it between physics steps.
Density 160 gives about 435 kg; the anchor is 10 000 N·s, so a 1250 kg car at about 30 km/h
knocks one over where a lamp goes at about 20. Registered within 320 m of the street
layer's anchor like the other props, with the position-based ids, so a felled board stays
down across street rebuilds.

The pillar instances were laid out all first pillars then all second ones; the prop
registry reads every batch as one board's instances side by side, so they are now written
that way. Nothing drawn changes.

## Light

`lampLightRig.ts`'s four shadow-casting spot lights now go to whichever lamps or boards are
nearest the player (`selectLights`, the old `selectLampLights` over two lists, with the
same hand-over fade). On a board a light takes the board's colour, stands just off the lit
face on the player's side, and is aimed 6 m out and down onto the ground, wide (1.3 rad,
penumbra 0.85) and three times a lamp's intensity (36 against 12), reaching 20 m. Crossing
to the board's back turns the light round and counts as a move, so the baked shadow map is
redrawn. Its shadow camera sees only the bodies that move, like the lamps', so a body by a
board throws a coloured-lit shadow away from it. `ThreeWorld.getNoSignBoards` hands the
runtime the committed street layer's boards.

No light was added: a change in the number of lights recompiles every program in the scene
(see the rig's header), and four shadow passes is what the lamps already cost.

## Trade-offs and things left undone

- Not looked at on screen. The intensity is reasoned from the lamps' (a body 4 m from a
  board gets about four times what a lamp's pool gives it), not tuned by eye; it is one
  constant, `BOARD_LIGHT_INTENSITY`.
- A board near the player takes a light a lamp had, so in a street with a board the lamps
  around it lose a real light to it. Their baked pools stay.
- A felled board's baked glow on the ground (the lamp light map) stays where it stood until
  the street layer is next rebuilt; so does its light, which follows the placement.

## Verification

```
vitest tests/world/props tests/world/threeWorld.test.ts   # 15 files, 329 passed (hitbox)
vitest tests/world/props/lampLightRig.test.ts              # 6 passed (light)
pnpm test:lean   # check: 213 files, 2581 passed, 3 skipped; @lean: 4 passed in 3.6 min
```
