# Grass that costs what is seen of it

Date: 2026-12-27
Branch: `claude/project-thread-0tvsnc` (merged to `main`)
Worktree: none (in place)

## Scope

leonel, 2026-12-27: "implement grass that is extremely optimized and performant".

There was grass from 2026-11-29 (`logs/2026-11-29-grass-blades-and-wind.md`), switched off for
everyone (`GRASS_AVAILABLE`). I read the ask as grass that is there for everyone, so it is on by
default, and built again from what the first one had shown to cost.

## Only the tufts that stand and are in view

The first grass was a lattice of blades wrapped round the player in the vertex shader: 39 thousand
vertices in two draws whatever there was to see, those behind the camera and on bare streets too,
each reading two textures and hashing its own place. Out to 17 m.

Now (`terrain/grassPatches.ts`) the CPU plants the ground round the camera in 4 m patches, once
each, a slice of a frame at a time, from the same `GrassGround` as before. A patch's tufts lie in
an order any beginning of which covers it evenly (the R2 sequence), so thinning by distance is
taking fewer from the front. `gather` copies those standing and in view into the instance buffers,
twenty bytes each, only when the camera has turned 5 degrees or moved half a metre. It takes a
tenth of a millisecond for the 1,900 or so tufts of an open meadow. Whole patches alone, without
looking at each tuft, sent 2,800 where 1,280 showed.

The shader does the same sum of distance and shrinks the last tufts of the order into the ground,
so none is seen to come or go. What is left is drawn wider with distance, and its colour goes over
into the ground's by the end of the 32 m.

## Lit in the vertex shader

With the vertices halved the grass cost as much as before. Drawn with a plain colour it cost
next to nothing: nine tenths was lighting each pixel of each blade as the ground is lit, and a thin
triangle shades the pixels beside it as well. `groundLight` (`render/shaderLighting.ts`) does those
sums once a corner, for the tuft's place on the ground: the sun with one tap of its shadow map, the
clouds' shadows, headlights, the sky, the lamps' pools and the wet. A pixel has only the fog left.
Photographed beside the per-pixel version by day and at 23:00 the two could not be told apart.

It is the matte shading (`matteShading.ts`) in every case. At High without the PS2 look the ground
takes a little of the sky's reflection on top, which the grass goes without.

## Settings

- On by default, and `GRASS_AVAILABLE` is gone. Every stored payload says off, since nothing else
  could be stored, so revision 14 turns it on once.
- The render budget pulls its reach in, to half at the least. Nothing is rebuilt for it.
- The gusts across a meadow's own colour are High's alone now: they cost every pixel of the meadow
  a texture read.
- Lawns are 15 or 16 cm, from 10: at 448 lines the shorter ones were specks.
- The blades part round the player's feet.

## Trade-offs and things left undone

- A tuft is one brightness: the edge of a shadow falls between tufts, not across a blade.
- Blades are single triangles. Close to, on a sharp screen with the PS2 look off, they look it.
- None at the performance tier, whose ground is lit another way.
- Nothing keeps the grass off bins and benches, and only the player parts it.

## Verification

Djurgarden, 18.13032, 59.3266, 1280x720, software rendering, the same page with the grass hidden
and shown in turn, the median of 126 frames each, two runs of each build in turn:

| | Vertices | Reach | A frame without | with | The grass |
| --- | --- | --- | --- | --- | --- |
| First grass | 39,000 | 17 m | 137.6, 138.6 ms | 148.7, 149.1 ms | 11 ms |
| Now | 21,600 | 32 m | 137.7, 135.0 ms | 143.0, 143.5 ms | 5 to 8 ms |

Before the light moved to the vertex shader it was 11 to 20 ms. On a street in Södermalm (18.0757,
59.3150) 21 tufts are drawn, on a verge.

`pnpm check`: ESLint 0 errors, types clean, Vitest 5,097 passed and 3 skipped. Playwright `@lean`: 12 passed. The full Playwright suite was not run.

Not timed on a phone.
