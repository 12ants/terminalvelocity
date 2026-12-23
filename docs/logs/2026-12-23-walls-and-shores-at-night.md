# Walls and shores that go dark at night

Date: 2026-12-23
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

Review light, water, buildings and greenery in screenshots, and improve the weakest one.

Photographed Gamla Stan, Djurgården, Sergels Torg and Nacka at noon, sunset and 22:00. The
weakest was the light at night, which is also what the game opens on: every facade was
brighter at midnight than at noon, evenly from the pavement to the top of a tower, round
windows that were dark, and every shore had a shining white outline.

## Walls take a share of the night's light

Two lights are lifted at night so that dark things stay readable: the flat street fill
(`SceneLighting.nightFill`), set for asphalt, and the sky's ambient (`SKY_STOPS`), set for the
ground, trees and vehicles. Plaster is many times paler than either. A bridge deck's concrete
had the same fault and the same cure on 2026-12-19.

`wallNightShare` in `shaderLighting.ts` gives a wall 30% of the night ambient, and 15% of the
fill at its foot down to 2% from 18 m up. The facades and the skyline both use it, so they
still match across the fade between them. A first try kept 34% of the fill and all the
ambient, a second 34% and 40%; walls still read as floodlit in both.

The lamps' own pools, headlights and the moon are not scaled. They are now what lights a wall
at night: a pool shows on the house beside it, and the moonlit side of a block differs from
the other. By day the ambient's share is exactly 1 and the fill is black, so nothing changes.

## Foam and shallows follow the hour

Both are `MeshBasicMaterial`s, which no light reaches. `setWaterSky` now also sets their
colour to the light on a level surface, relative to noon's, never above 1.

## Trade-offs and things left undone

- One house in ten still has a single lit window (`LIT_WINDOW_BUILDING_SHARE`). The deserted
  town is a choice, not a fault, so the city was not lit up from inside.
- Roads keep the full fill, so a gravel path far from any lamp is still pale at night. The
  road surface was being changed on another branch.
- Roofs, gables and landmark models are standard materials and keep the full night ambient.
- Cost was not measured on a GPU. It is a few arithmetic operations a wall fragment and one
  colour write a lighting update; no texture fetch, draw call or build work is added.

## Verification

```
eslint .                       # 0 errors, 273 warnings
tsc --noEmit -p .              # clean
vitest run                     # 352 files, 4152 passed, 3 skipped
playwright test --grep @lean   # 11 passed (7.2 min, software WebGL)
```

Same poses before and after at Gamla Stan and Nacka. Over Gamla Stan's roofs the two noon
frames differ by 0.002 of 255 on average. The full Playwright suite was not run.

## Follow-ups

In [`docs/todo/rendering.md`](../todo/rendering.md): clouds, the shore drawn across open water
at Gamla Stan, gravel paths at night.
