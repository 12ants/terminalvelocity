# The clouds throw shadows

Date: 2026-12-25
Branch: `claude/project-thread-baatgp` (merged to `main`)
Worktree: none (in place)

## Scope

"add cloud shadows". Read as: shadows under the clouds the sky already draws, drifting with
them over everything the sun lights.

## The shadow is the dome's own noise, read toward the sun

`src/world/render/cloudShadow.ts`. A fragment asks where the way to the sun meets the cloud
layer and reads the dome's noise there, with the dome's height, drift, cover and flattening
(`CURVATURE`), so a place goes dim as the cloud seen from it crosses the sun, and the weather
opens and closes both together. It takes only the sun: the sky's light and the lamps stay.

- **In the materials, not a pass or the shadow map.** The shadow map covers the streets round
  the player and is redrawn only when it must be; clouds move every frame and cover the town.
- **One set of uniforms** (`CLOUD_SHADOW_UNIFORMS`), as the wetness has. Roads, facades and the
  skyline multiply it into their shadow mask; three's own materials take it in the sun's part
  of the light loop, patched like `unlitLights.ts`. A material whose own shader hook replaces
  the shared one (rail beds, pitch lines, platforms) has no `CLOUD_SHADOW_AT` and stays in the
  sun: an unset sampler would sit on a unit that may hold a shadow map, which GL refuses.
- **Two fetches at most.** The broad noise alone settles open sky and a cloud's solid middle;
  only near an edge is the finer noise read. At a low automatic quality the edge stays smooth.
- **Depth 0.7, softness 0.06.** A first try at 0.62 and 0.1 on the broad noise alone could
  hardly be seen: the haze shows a few hundred metres and the edge was as wide as that.
- **None at night, in mist, under a closed sky, or with the sun low** (`SUN_RISE`): there they
  would be drawn out over kilometres and run across town as the clock turns.

## Trade-offs and things left undone

- Fair weather is a little darker on average than before, as part of it is now in shade.
- **Rail beds, pitch lines and platforms** take no cloud shadow (above).
- The shore's foam and shallows, which no light reaches, are lit by the hour alone.
- No switch in the settings.

## Verification

Before and after photographed over Djurgården, Gamla Stan and Slussen, and in the PS2 look; no
shader or GL error in the console.

Cost, in software rendering, the shadow switched on and off by turns in one page: 98.5 ms
against 91.2 ms a frame in the PS2 look with automatic quality (Slussen), 263 ms against 255 ms
without them (Djurgården). Software pays far more for a texture fetch than a GPU does.
Not measured on a phone.

The most textures one shader now reads is 12 (the ground at night), of the 16 a phone has.

With `main` of the same evening merged in:

```
eslint         # 0 errors
pnpm typecheck # clean
pnpm test      # 432 files, 4837 tests, 3 skipped
playwright --grep @lean  # 12 specs, in two shards
```

## Follow-ups

- Measure on a phone; a switch in the settings if it shows.
- The materials left in the sun (above), in `docs/todo/rendering.md`.
