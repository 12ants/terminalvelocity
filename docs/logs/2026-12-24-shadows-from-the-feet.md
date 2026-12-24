# The player's shadow from lamps and signs starts at the feet

Date: 2026-12-24
Branch: `claude/project-thread-rka212` (open)
Worktree: none (in place)

## Scope

"Improve how the player's shadow renders from lights and signs so it doesn't look cut off
before the feet but is more smooth like the shadow it casts from the sun." The traffic lights
of the same request are in a branch of their own.

## What was wrong

At a low automatic quality the shadow was a decal: a soft bar whose square end lay at the
middle of the body. It showed as an edge across the shoes, was drawn over them (5 cm up, plus
the ground pull), and stayed the same bar whatever the body did. It was one flat quad, so a
slope buried it. At high quality the four real lights cast shadows, but a street lamp's is a
tenth of the light of its own baked pool, so under a lamp there was none to see.

## The body's own outline

`bodySilhouettes.ts` draws the body flat white from each light into a 96 px tile of one
texture, and the decal reads it back along the line to the light, blurred by nothing much at
the feet and more with distance. The feet's shadow is where the feet are because the
projection is the light's own. A faint round contact shade fills in between the legs.

The strip follows the ground, asked for at eight places along it and only once the body has
moved 2 cm. It does not climb walls.

Each shadow takes out its own light's share of what falls there, not all of it, and the last
one fades as a light left out comes level with it, so they no longer swap with a jump.

At high quality the lamps' decals are drawn as well; boards and traffic lights keep the real
lights' shadows.

## Trade-offs and things left undone

- Cars and the bus keep a soft patch, now round at both ends: up to 56 meshes a light.
- Two shadows at the lowest quality instead of three.
- Only the player's own body has one, as before.

## Verification

Photographed at 18.0440, 59.3180 at 23:00 beside a lamp and an ad board, at full and at 35%
quality, before and after.

At 35%, 392x855, software rendering: two outlines a frame, 4 draws and 2,310 triangles in
all, 0.27 ms of script against 4.3 ms for the rest of the drawing. No phone reading.

That was before the outline was given mipmaps, which took away faint stripes along the
longest shadows.

```
eslint .             # 0 errors
tsc --noEmit         # clean
vitest run           # 394 files, 4536 passed, 3 skipped (before the mipmaps)
  props, render and threeWorld again after: 61 files, 780 passed
playwright @lean     # 11 passed
```

The full e2e suite was not run.

## Follow-ups

- Shadows of NPCs and parked cars in the lamps' light (`docs/todo/camera.md`).
