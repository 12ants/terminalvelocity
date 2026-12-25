# Rain that lands: rings, soaked walls, spray, slippery roads and its sound

Date: 2026-12-25
Branch: `claude/project-thread-53w9dx` (open)
Worktree: none (in place)

## Scope

"Make the rain affect the world more." Rain already darkened the ground, left puddles and coloured
the sky. Read as: everything else it falls on should show it too, and it should be felt when
driving and heard.

## Where drops land (`render/wetness.ts`, `worldMaterials.ts`)

Rings spread in puddles and on open water, and a drop splashes on any wet paving. All of it is
worked out in the shaders that already draw those surfaces, from one clock (`setRainClock`), and
only near the eye: a ring further off is under a pixel, and over a lamp's reflection it was black
and white pepper until the fade was drawn in and the ring's contrast capped.

## What gets wet

- **Walls**, near and skyline alike: the side the wind drives the rain at soaks, in dark runs from
  the top, the lee side takes 30%, and every foot is splashed. The wind is the falling streaks' own.
- **Roofs, trees and cars** darken on their upper sides and mirror some sky. A material asks for it
  (`rainedOn`): the same shader draws furniture, faces and bus cabins, which stay dry. It is a
  uniform, so no program is added. The camper is left out, as its cabin is the same model.

## Driving

- A soaked road leaves a tyre 62% of its grip (`wetRoad.ts`), less loss as it dries. Dry is exactly
  as before. Down a tunnel the road is dry.
- `wheelSpray.ts`: wheels throw spray from 5 m/s, on paved roads only. One draw call for every
  vehicle, the bus included, and none in the dry.

## Sound

`rainSound.ts` makes it in the browser: a hiss and a low drumming, of which a roof leaves the
drumming. It follows how hard it rains, is silent over the title, and is under Sound effects.

## Trade-offs and things left undone

- Ground under a bridge still gets as wet as the rest, rings included.
- The player, props, street furniture and railings stay dry to look at.
- At a low automatic quality there are no rings and no runs on walls, only the darker colours.
- Other players' vehicles throw no spray. Not measured on a phone.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 420 files, 4755 passed, 3 skipped
playwright @lean # 12 passed (two shards)
```

Photographed in rain at Hornstull (noon and 22:00) and on Riddarfjärden, and driven at the Nacka
start. The sound was rendered and measured, not heard: about -31 dB in the open and -37 dB under a
roof, against the piano's -27 dB.
