# Weather you can see: wet streets, moods and a rainbow

Date: 2026-12-24
Branch: `claude/project-thread-a7zq3z` (open)
Worktree: none (in place)

## Scope

"Continue and make weather effect the visuals and colors more." Read as: the ground should show the
rain, and each kind of weather should have a colour of its own rather than more or less grey.

## Wet ground (`render/wetness.ts`)

`Weather.wet` follows the rain and outlasts it by 3.5 game hours, about two minutes of play. It is
worked out from the rain of the hours before, not stored up, so dragging the clock back dries the
street again. A mist leaves the ground a little damp.

One set of uniforms, shared by reference, reaches every road (`roadStyle.ts`) and every ground,
field and pavement material (`withLampPools`). A soaked surface loses 38% of its colour, holds
puddles in its hollows, and mirrors by Fresnel what the shaders already know: the sky's two colours,
the low sun, and the lamps.

The lamps' reflections are read from the baked lamp map: the mirrored ray is followed up to where a
lamp hangs, and the map is read there. Two heights are averaged, which draws a light out long as a
rough wet street does. Traffic lights and lit signs are in that map, so they reflect in their own
colours. Nothing is drawn twice.

Grass and soil only darken (`WET_GLOSS`). Kerb faces, deck walls and tunnels stay dry.

## Colours (`weatheredSky`)

Bad weather leaves the lamps' amber as the one warm thing, so its colours are picked against it:

| Weather | By day | Low sun and night |
| --- | --- | --- |
| Overcast | pewter | mauve |
| Rain | blue-green | indigo |
| Mist | pearl | peach, brighter than the sky behind |
| Clear | a deeper blue overhead, cooler shade | as fair |
| After rain | the same blue, a more golden sun | stronger glow |

`fair` is still the sky as it was, to the byte. Sun out over wet ground also raises a rainbow
opposite the sun, in the sky dome's shader. "After rain" is a new choice in Settings, Sky, Weather;
changing weather is never dealt it, but passes through it when rain gives way to fair weather.

## To force it

Settings, Sky, Weather: Rain, or After rain for wet ground without the drops, or Fair for dry. In
storage, `weather` in `terminalvelocity:user-settings` (`rain`, `clearing`, `fair`).

## Cost

No new draw, pass or program: a branch on a uniform when dry. Median night frame at Hornstull in
software rendering, 840 x 472, same page, five rounds of each in turn: dry 386 ms, wet 399 ms, wet at a low quality
401 ms. So about 3 to 4% when wet, and the low-quality version (`uWetPlain`: no puddles, one look
at the lamps in place of two) showed no gain here. It is kept for phones, where texture reads
weigh more. Not measured on a phone, nor was dry against the build before.

## Trade-offs and things left undone

- Buildings, people and cars are not in the reflections, and headlights leave no streak.
- Ground under a bridge gets as wet as the rest. Walls and roofs do not get darker.
- No drops' rings in puddles, no sound of rain, no snow.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 391 files, 4471 passed, 3 skipped, 1 timed out: working out the wetness had made
                 # weatherAt slow. It now looks back only near a rainy spell, and that file passes
playwright @lean # 11 passed
```

After that run only the strength of the lamps' reflections was turned down. Photographed at
Hornstull in rain and after it at noon, dusk and 22:00, before and after, and the rainbow at
Riddarholmen. Mist, overcast and clear were checked by tests this time, not photographed; nor was
the PS2 look, a phone, or changing weather as it dries.
