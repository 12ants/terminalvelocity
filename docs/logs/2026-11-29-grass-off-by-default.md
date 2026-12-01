# The grass is a setting, off by default, and costs less when on

Date: 2026-11-29
Branch: `ccr-bb8d4f9f-ld720h` (open)
Worktree: none (in place)

## Scope

"Make the grass more performant and off by default (no prompt)": the blades and wind of
[`2026-11-29-grass-blades-and-wind.md`](2026-11-29-grass-blades-and-wind.md), merged that
morning, on by default at every tier but performance. My calls, no questions asked:

1. A player setting, `RenderOptions.grass`, off by default, in the settings panel with the
   other render switches ("Grass").
2. Off means off: no blades drawn, no grid worked out, no sampler built with the world, no
   shader compiled for them, and no gusts across a meadow's colour either, since that is
   the same wind and costs a fetch every pixel of a field.
3. On, fewer vertices and none drawn where nothing can be seen.

## 1. The setting (`renderOptions.ts`, `App.tsx`)

`grass: false` in `DEFAULT_RENDER_OPTIONS`, stored and read back with the other switches;
`EffectiveRenderQuality.grassBlades` is `options.grass && !performance`. Switching it
rebuilds the world as every render switch does, which builds the grass's sampler when it is
on and leaves it out when it is off. The grass layer itself stays in the scene, hidden, and
its one program is compiled with the first build that has it on (the rebuild the switch
starts), not at load where nobody asked for it, nor on the frame it is first drawn.

## 2. The gusts go with it (`surfacePattern.ts`' `stillSurface`)

A landuse polygon's pattern loses its `sway` when the grass is off, so the gust branch of
the surface shader is skipped (a uniform, so the program is the same). The ground's own
pattern has none.

## 3. Cheaper when on (`grassTufts.ts`, `grassField.ts`)

- **Smaller rings**: the near ring to 6.5 m (44 slots of 0.3 m, was 56 to 8 m), the far to
  17 m (60 slots of 0.6 m, was 72 to 21 m): 39 thousand vertices, from 59. Past 17 m a far
  blade was a pixel or two under the PS2 look, and a meadow's colour carries the gusts on.
- **Not drawn when nothing can be seen** (`GrassLayer.cull`, before every render as the fog
  cull is): with no grass in the field round the player (a street, a square, a city block),
  or with the camera more than 37 m from the player's feet (from the air, a camera left
  behind), neither ring is drawn at all. The field counts its texels with grass as it writes
  and empties them (`GrassField.grassy`).
- **A smaller field**: 96 texels a side, 48 m, from 128 and 64 m: 6 m past the far ring's
  lattice for the strips coming in. A new build's refill is 9 thousand texels, from 16.

Under SwiftShader, at 448 lines, the throwaway page of a meadow filling the screen (the worst
case), alternating, on one container:

| Version | Grass | No grass |
| --- | --- | --- |
| As merged (59k vertices) | 55.0 / 57.7 ms | 38.9 / 38.4 ms |
| Smaller rings and field (39k vertices) | 53.7 / 52.8 ms | 40.1 / 39.0 ms |

From +16-19 ms to +13-14 ms in the worst case. Doing the wind's fetch and arithmetic for a
blade's tip alone, in a branch off its two root corners, saved nothing (+15 ms): neighbouring
vertices are shaded together, and a blade's three are neighbours. Taken out.

## Trade-offs and things left undone

- **The grass ends 4 m sooner.** At 17 m under the PS2 look it was a scatter of single pixels;
  without the PS2 look, a little more of a lawn is flat colour.
- **The rings are drawn whole or not at all**: culling them in blocks saved nothing measured
  (the earlier log).

## Verification

```
pnpm check        # lint, typecheck clean; 268 files, 3213 tests passed, 3 skipped
pnpm perf:build   # without the grass meshes the world's fingerprint is 6e4369b3, main's, and
                  # the street's 5de509f8, main's; 5 slices fewer a build than main (no
                  # sampler with the grass off), times within the noise
pnpm test:lean    # check as above, then the @lean slice: 9 passed (8.0 min), the rails test
                  # in e2e/tunnels.spec.ts among them (1.1 min), which failed on this
                  # container before the forced-layer fix of the grass's first log
```

In-game screenshots at the woods and open ground by the start, at eye height, with the grass
switched on and at the default: the blades fade out before the kerb, and the default has none.

## Follow-ups

- Those of the earlier log: bodies parting the grass, trees in the wind, the field refilled
  whole for each street layer's pavements.
