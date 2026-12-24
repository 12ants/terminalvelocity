# Colour by opposites: an hour's light and its shade, a street's key colour

Date: 2026-12-24
Branch: `claude/project-thread-a7zq3z` (open)
Worktree: none (in place)

## Scope

"Make the world look more interesting and beautiful by applying color theory." Read as the
whole world's palette by day, sunset and night, kept believable, at no cost per frame.

## The hours (`render/timeOfDay.ts`)

Complementary pairs: the light is warm and what fills its shadow is the hue opposite.

- **Sunset** had an orange sun, an orange horizon all the way round and an orange haze, so the
  frame was one brown. The horizon is a peach now and the zenith a clearer blue; the orange is
  left to the sun's side of the sky, which `sunGlow` already draws. A redder horizon was tried
  first: mixed with the blue above it, it turned the whole sky pink.
- **Golden hour** has a stop of its own (0.15). A straight mix of sunset's peach and the day's
  blue goes through grey.
- **Blue hour**: the -0.15 stop is an indigo rather than nearly night, so the lamps' amber has
  something to stand against. Another stop at -0.5 ends it: by 22:00 a wall above the lamps has
  to be half as bright again as the sky (`nightBalance.test.ts`).
- The low sun barely grazes level ground, which left it nearly black. The sky's fill is about
  a third stronger from sunset through the golden hour, and bluer.

## Walls (`buildings/facadePalette.ts`)

Every unmapped wall rolled its colour alone from the region's whole box, so any street was the
same confetti as the next. A 170 m quarter now has a key colour, picked by the region's own
weights: the key is painted four times as often, its neighbours on the wheel 1.8 times, whites
and greys as before, and anything else a third as often, as the accent. Because the key is
drawn by the same weights the city's mix stays within 8 points of what it was. It works on
every region's table. Stockholm's blocks also got a grey-blue and a sage at 5% each, the
opposites of ochre and of brick. Mapped colours are untouched.

## Greenery (`groundGeometry.ts`, `regionalGround.ts`)

Lawns and meadows lean to yellow and woods to blue, at nearly the lightness they had. The kinds
part by temperature rather than by tone, since tone made patchwork seams before.

## Trade-offs and things left undone

- A quarter's edge is a straight line on a grid, not a street. Two houses facing each other can
  belong to different ones; the shared neutrals hide it.
- Roof colours were left alone: they had just been redone.
- The optional colour grades (`colorGrade.ts`) were tuned on the old palette and not revisited.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 385 files, 4430 passed, 3 skipped
                 # then the -0.5 stop's sky was lifted: 4 render files re-run, 66 passed
playwright @lean # 11 passed, on the final colours
                 # after merging main (courtyards): 385 files, 4434 passed, 3 skipped
```

Djurgården, Riddarholmen, Slussen and Medborgarplatsen photographed at day, sunset, blue hour
and night, against `main`, in Balanced with the PS2 look off. Not looked at: other regions,
the PS2 look, a phone.
