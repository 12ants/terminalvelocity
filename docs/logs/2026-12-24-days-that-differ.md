# Days that differ, and weather that changes

Date: 2026-12-24
Branch: `claude/project-thread-a7zq3z` (open)
Worktree: none (in place)

## Scope

"Make the day night cycle differ randomly and fluctuate with weather changes." Read as both: the
length and the look of each day are random, and weather comes and goes through it.

## One clock, one seed (`render/weather.ts`)

The weather and a day's character are pure functions of a random seed per page load and the game's
clock (days run, and the hour), not of accumulated steps. So dragging the time slider shows that
hour's weather, a paused day holds its weather, and a dropped frame changes nothing. The clock
wraps at midnight and does not say so; `App.tsx` counts the days, and only while the clock runs
itself, so a slider dragged from evening to morning stays in its day.

A spell lasts five game hours, three to four minutes of play, and turns into the next over its
last 45%. Rain starts only when the mix is 70% of the way there: mixed straight, the first drops
fell out of blue sky. Good weather leads (52% clear or fair, 12% rain), and wet weather is rare
over deserts.

A day's night, golden hours and daytime each run up to a third faster or slower. Its sunset leans
rose or gold by brightness, never adding light, and only while the sun is low, so days meet at
midnight without a step.

## What weather does to the frame

It moves uniforms already there: the light, the sky's two colours, the fog density, and where the
clouds' noise becomes cloud (`uCloudEdge`, a constant before). `fair` is the sky as it was.
`starVisibility` is left alone, because the lamps and windows run on it, and the ambient is not
lowered, because at night it is what makes an unlit street playable.

Rain (`render/rain.ts`) is one draw call of up to 1,600 lines in a box round the camera, placed in
the vertex shader. None within 2.6 m, for the cockpit cameras, and none while the player is aboard
the bus, in a shop or underground.

## Trade-offs and things left undone

- Roads do not get wet and rain makes no sound. No snow or thunder.
- Lamps do not come on in a dark noon rain: they run on the night factor.
- In multiplayer each player has weather of their own, as each has a clock of their own.
- Rain falls through bridges and awnings.
- The frame cost was not measured, on a phone or here.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 386 files, 4447 passed, 3 skipped
playwright @lean # 11 passed, before merging main (crossings)
vitest run       # after merging it: 387 files, 4440 passed, 3 skipped
```

Photographed at Riddarholmen in clear, mist, overcast and rain at 14:00, 18:00 and 22:00, and at a
phone's size with the PS2 look on. The changing weather and the days' sunsets were checked by
tests, not watched through a whole day.

## Follow-ups

- Wet asphalt that mirrors the lamps, and the sound of rain (`docs/todo/rendering.md`).
