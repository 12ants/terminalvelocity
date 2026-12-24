# Light lands on the player, vehicles and walls

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Continue with optimizations and make sure the lights actually land on the
player/vehicle/building, even the street lights."

## Street lamps on bodies

The street lamps' light is the baked lamp map. Roads, facades, the skyline and the ground read
it; everything with a plain three.js material did not: the player, vehicles, trains, trees,
props, roofs, balconies. The four real lights in the nearest lamps were meant to cover those,
but at 12 cd they give about a tenth of a pool's light a few metres away, and at low quality
they have been out since [baked nights](2026-12-23-baked-nights.md). So a car stood flat
blue-grey beside a bright wall.

Every `MeshStandardMaterial` and `MeshLambertMaterial` now reads the map unless it has a shader
hook of its own (`installBodyLampPools`, on the prototypes: about thirty files make such
materials and loaded models bring more). Even light all round does not read as light on a small
body, so the direction to the lamp comes from which way the pool gets brighter.

## Headlights on the road

A headlight 0.9 m up meets the road ten metres on at a cosine of 0.07, so the beams left no mark
on it. Making them stronger alone would have burned out any wall in front. Instead a spotlight's
falloff with angle is lifted at a graze (`SPOT_GRAZE`), in the project's shaders and in three's,
and the beams fade with distance rather than its power of 1.5, at 32 cd instead of 26 (bus 38
for 34, trains 40 for 32, aircraft 42 for 34).

## Fewer lights at low quality

The lamps' four real lights were at 0 at low quality but still in the scene, so every vertex
worked out four shadow coordinates and every program was built for fifteen spotlights.
`nightLights.ts` has a third set without them. Its programs are prepared one at a time and the
lights go when they are ready: a phone that has just dropped its quality is not given a burst of
shader links.

## Trade-offs and things left undone

- Bodies take up to five texture reads a pixel within a lamp's pool, one outside it, none by day.
- A body does not shade another in the baked light. The decal under the player stays.
- The lamp map is flat, so a lamp behind a wall lights what stands in front of it.

## Verification

Production builds of main and this branch, night drive at 18.0343, 59.3153, 35% quality:

- whole frame in software rendering, 392x760, taking turns: 118 to 94 ms (median), 113 to 84
  (fastest quarter); 15 spotlights in the scene to 11
- script per frame with drawing stubbed: 6.8 to 6.6 ms, 204 and 205 draws

No phone reading yet.

```
eslint .             # 0 errors
tsc --noEmit         # clean
vitest run           # 378 files, 4360 passed, 3 skipped
playwright @lean     # 11 passed
```

The full e2e suite was not run.

## Follow-ups

- Compare a new speed test from the phone with the first one's 43 ms of waiting.
