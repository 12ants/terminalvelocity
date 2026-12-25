# Fainter, faster wear that suits the rain

Date: 2026-12-25
Branch: `claude/project-thread-hcsx10` (open)
Worktree: none (in place)

## Scope

"Make the changes more subtle and better performing", then "make the rain effects not clash",
about the worn walls, props, roads and sidewalks of the same day.

## Fainter

Every strength is about halved: dirt runs, wall feet, patches, fallen plaster, sill drips, roof
moss, dust, rust, cracks, chips and mossy joints. The ground's reaches 10 to 24 m, not 22 to 48.

## Faster

- The patterns are baked once into two 256 px textures (`render/wearTextures.ts`), about 20 ms at
  startup, and read with one fetch where there were up to a dozen noises a pixel. Hashed texel by
  texel the baking took 0.2 s.
- Far walls take no fetch: only their foot and eaves are darker.
- At a low automatic quality, where a phone runs, all of it is skipped.

Only those surfaces drawn, software rendering, 800x450, three builds in turn, 60 frames each,
30th percentile in ms:

| View | No wear | Before | Now |
|---|---|---|---|
| Walls close by | 70.0 | 77.3 | 76.7 |
| Walls far off | 59.3 | 64.9 | 63.1 |
| Ground | 59.1 | 62.0 | 61.1 |
| Props | 11.4 | 12.5 | 12.8 |

The steps between "before" and "now" are within the noise of the measurement. A software
renderer pays far more for a texture fetch than a graphics chip does, so a chip may gain more;
that is a guess. At low quality all three are alike. Measured before the rain changes below, dry,
and not on a phone.

## In the rain

- **Walls** had two sets of stripes, the dirt's and the water's, each in a pattern of its own.
  Water now runs where the dirt has (`WET_WALL_GLSL` reads `wallWear`), in softer runs, and the
  dirt of the runs gives way to it.
- **Cracks and moss** lay on top of a puddle's shine. Standing water now hides them.
- **Street furniture** stood dry and dusty in a soaked street. What is worn now gets wet too
  (`withWear` calls `rainedOn`), and the rain takes most of its dust off.

## Cracks in dashes

The baked cracks first came out as dashes: a crack is thinner than a texel, and a plain distance
never reaches nought between two of them. The distance is stored with its sign instead. The mip
level is capped, as averaged further both sides of a crack come to its middle.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 429 files, 4812 passed, 3 skipped
playwright @lean # 11 passed, 1 failed (below)
```

`places.spec.ts` failed once, in the whole slice: after the reload no speech followed the E at the
fridge. Alone it passed twice here and twice on main, so it is taken for a slip of timing under
load, not this change; it was not chased further.

Photographed at Hornstull and in Gamla stan by day, dry and in rain, and at Hornstull in rain at
23:00. Not looked at: the PS2 look and places outside Stockholm.
