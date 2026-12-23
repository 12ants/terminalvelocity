# Rivers follow their valleys, and steps stand clear of the pavement

Date: 2026-12-23
Branch: `claude/project-thread-922gwf` (open)
Worktree: none (in place)

## Scope

"Take a lot of screenshots (even outside of Stockholm) and look for areas of improvement."
This is the part outside Stockholm: 21 places, four views each, from Kiruna to Singapore.

## Rivers that fall

Every water polygon was one flat sheet at its commonest ground height. The Vispa in Zermatt
drops 30 m over the map around the player, so it stood about a metre over its banks by the
station. `terrain/riverFall.ts` gives such a river a surface of its own:

- The ground is read every 12 m along the shores, the lowest across the river there, so it
  is level from bank to bank. At a river's own end "across" runs down its length, so the
  shore either side caps how far across is read.
- No sample stands steeper than 15% over another: what a sample gets wrong is always too
  high, a bank or a bridge. The surface is then a weighted mean of the nearest samples. The
  first version took the slope limit itself as the surface, which bulged up to 1.5 m
  between two samples.
- At its mouth it takes the level of the lake it runs into.
- Only a `river` whose samples span 4 m (5th to 95th percentile) falls. Lakes, canals and
  level rivers are drawn exactly as before.
- The sheet and its bed are split into triangles of at most 20 m (`bentSheet`). Bending the
  triangulation as it came left one long thin triangle along a straight bank, standing over
  every dip as a blue strip.

The water index asks the same surface, so a swimmer floats where the water is drawn.

## Steps through the pavement

`stairways.ts` laid treads 2 cm over the ground at the middle of the way. A pavement is 8.5 cm
over it, and a hill also runs across the flight, so beside Lombard Street the pavement cut
through the steps in a row of blades. Treads are now over the ground at the middle and both
sides, and clear of the pavement (`TREAD_LIFT`, 2 cm to 10.5 cm).

## Trade-offs and things left undone

- A flight across a steep slope has a taller side on its low side.
- A river's mouth can still drop by up to about a metre where its bank is steep (Årsta).
- Straight seams in the ground under the camera, seen at first in Geiranger and Skåne, came
  from putting the camera exactly over the player, not from the world.

## Verification

```
eslint .            # 0 errors, 317 warnings
tsc --noEmit        # clean
vitest run          # 363 files, 4231 tests passed, 3 skipped
playwright @lean    # 11 passed, in two shards
```

## Follow-ups

In `docs/todo/rendering.md`, "From the places outside Stockholm".
