# Thinner haze, ad boards from far away, lights that fade in, full resolution

Date: 2027-01-02
Branch: `claude/project-thread-s5qsk5`
Worktree: none (in place)

## Scope

Leonel: "make lights fade in and make ad signs render from further away and have way less
haze on as default and don't push resolution below 100%".

Read as: (1) the lamps' glow and the light on the ground come up instead of popping in;
(2) the free-standing ad boards are drawn much farther; (3) the default haze is much
thinner; (4) the game never lowers the resolution by itself. The player's own Resolution
slider still goes below 100%.

## Haze

`DEFAULT_HAZE` is 0.35, was 1. Tried at 1, 0.5 and 0.35: at 0.35 the streets, the water and
the view from the air are clear, and the edge of the city still comes out of haze at the
unchanged 320 m draw distance. A stored haze of exactly 1 from before
`RENDER_OPTIONS_REVISION` 17 is the old default rather than a choice, so it moves too.

Roads are built as far as the haze lets them be seen, so a thinner haze would have built far
more of them. `ROAD_FOG_SHARE` (0.76) holds that reach where it was: Sergels torg builds the
same 3,187 roads as before.

## Resolution

The render budget took the pixel ratio down to 35% and the PS2 look's lines to 65%. It no
longer touches either, and the Resolution setting's "Auto" is gone (a stored one reads as
100%). Automatic quality still simplifies shadows, bloom and detail.

## Ad boards

Drawn to `boardDistance`, 300 m by default, was 90 m with the lamp posts. It follows the
Detail distance slider and stops at the skyline. At most 48 boards a build, was 20. Boards
beyond the other props' reach still keep clear of surveyed objects and mapped trees there, so
a board does not move when the player comes closer.

## Lights

A rebuild replaces the lamp light map, which made every new pool appear at once. The new map
now crossfades from what the old one showed over `LIGHT_FADE_SECONDS` (2), in 24 steps so the
texture is not uploaded every frame. Each lamp's halo carries the time it arrived and comes
up over the same two seconds in the shader. Both read the one animation clock. Halos are left
out of the dithered reveal, which would fade them a second time.

## Trade-offs and things left undone

- More is drawn. At Hornstull, by day 154 to 179 draws and 59.8k to 89.4k triangles; by
  night 164 to 188 draws and 64.4k to 89.1k. Frame time in software rendering did not differ
  beyond the noise (about 140 ms both).
- A phone that automatic quality used to take to its lowest step now draws about 2.4 times
  the pixels there, and may run slower. Not timed on a phone.
- Beyond the lamps' reach the night has a flat fill; where it meets the pools it still
  changes at once.
- No picture shows a board that only appears after the change. What stands behind it is the
  count round the player (Hornstull 7 to 18, 18.0440,59.3180 4 to 16) and the tests.

## Verification

```
tsc --noEmit                # clean
eslint src tests scripts    # 0 errors, 502 warnings
vitest run                  # 491 files, 5,341 passed, 3 skipped
playwright --grep @lean     # 13 passed
```

Running game: after moving 110 m at night the light on the ground rose over about two seconds
instead of jumping. Building Sergels torg took 9.1/8.0/8.1 s before, 10.0/7.6/6.9 s after.

## Follow-ups

- Time it on a phone with Menu > Speed test ([rendering](../todo/rendering.md)).
- Fade the flat night fill as well.
