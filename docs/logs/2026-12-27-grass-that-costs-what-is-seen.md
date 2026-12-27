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
into the ground's by the end of the reach.

## Lit in the vertex shader

With the vertices halved the grass cost as much as before. Drawn with a plain colour it cost
next to nothing: nine tenths was lighting each pixel of each blade as the ground is lit, and a thin
triangle shades the pixels beside it as well. `groundLight` (`render/shaderLighting.ts`) does those
sums once a corner, for the tuft's place on the ground: the sun with one tap of its shadow map, the
clouds' shadows, headlights, the sky, the lamps' pools and the wet. A pixel has only the fog left.
Photographed beside the per-pixel version by day and at 23:00 the two could not be told apart.

It is the matte shading (`matteShading.ts`) in every case. At High without the PS2 look the ground
takes a little of the sky's reflection on top, which the grass goes without.

## Only right by the player

leonel, on the pictures of the first version, which reached 32 m: "make it only appear extremely
near". It now ends 10 m from the camera, thinning out over the last 5 (`GRASS_REACH`,
`GRASS_FULL`, `GRASS_LAST`). On foot the camera is some 6 m behind the player, so that is about
4 m past them; much shorter and the grass would end before their feet. For the same reason the
render budget now pulls it in to 8 m at the least, no longer to half.

## Lusher, after two examples

leonel then pointed to two examples: James Smyth's three-grass-demo (MIT; looked at, no code
taken) and Alvaro Saburido's "Creating a grass field with TSL". What was taken from them:

- Blades of two pieces that curve, bent by the square of the way up, twelve tufts a square metre
  in place of nine, a little broader, darker at the root and lighter at the tip.
- The wind as waves travelling downwind (`WAVE`), in place of a flutter each blade had to itself.
- Taller and shorter patches some 2.6 m apart (`sward`), worked out as a patch is planted.

Not taken: their brighter greens, since the ground here is muted on purpose and the blades take
its colour, and TSL, which the renderer does not run. Five blades and fourteen tufts a square
metre were tried and cost 10 ms.

## Round the player, not the camera

leonel, on the screenshots of that: "make it shorter, denser, player centric and closer", then
"further from the player the grass should get shorter".

- Distances are from the player (`uGrassBody`, `gather`'s x and z): 4 m out, thinning over the
  last 2. The camera only decides what is in view, and past 20 to 30 m from the player there is
  none, so that a helicopter has no dark spot under it.
- 36 tufts a square metre in place of 12, in patches of 2 m, planted 3 m ahead of the reach.
- Shorter: a meadow about 21 cm where it was 36, a lawn 12 from 15 (`short`).
- Tapered from 0.8 m out to 15 % of its height at the end (`TAPER`), and a little narrower with it.
- The render budget pulls it in to 0.6 of the reach at the least, as the camera's distance to the
  player no longer comes into it.

## Even shorter, denser and closer

leonel, on that: "even shorter, denser and closer". 2.6 m round the player, 72 tufts a square
metre in 1.5 m patches, a meadow about 14 cm tall and a lawn 7. As it was, with the blades of two
pieces, it cost 8 to 9 ms; at fourteen centimetres the bend could not be seen, so a blade is one
triangle again, and it costs 1 to 3.

## At a walker's feet

Asked for it smaller twice more, leonel compared three (2.6 m and 14 cm, 1.7 m and 9 cm, 1.1 m and
6 cm) and chose: "do c but only while on foot and do it a bit bigger". So 1.4 m round the player,
two hundred tufts a square metre, a meadow about 7 cm tall and a lawn 4, in 1 m patches asked of
the ground every 25 cm, as blades this short show the ground's height being out by a few.

`ThreeWorld.setOnFoot`: in a vehicle, on the horse, in a seat or on the bus there is none and none
is planted. It draws in over half a second as the player gets on, and comes out as they get off.

## Settings

- On by default, and `GRASS_AVAILABLE` is gone. Every stored payload says off, since nothing else
  could be stored, so revision 14 turns it on once.
- The render budget pulls its reach in, to 0.6 of it at the least. Nothing is rebuilt for it.
- The gusts across a meadow's own colour are High's alone now: they cost every pixel of the meadow
  a texture read.
- Lawns are 15 or 16 cm, from 10: at 448 lines the shorter ones were specks.
- The blades part round the player's feet.

## Trade-offs and things left undone

- A tuft is one brightness: the edge of a shadow falls between tufts, not across a blade.
- Blades are single triangles. Seen from a hand's breadth they look it.
- From the usual camera the blades are a few pixels each and read as a texture, not as blades.
- None at the performance tier, whose ground is lit another way.
- Nothing keeps the grass off bins and benches, and only the player parts it.

## Verification

Djurgarden, 18.13032, 59.3266, 1280x720, software rendering, the same page with the grass hidden
and shown in turn, the median of 126 frames each, two runs of each build in turn:

| | Vertices | Reach | A frame without | with | The grass |
| --- | --- | --- | --- | --- | --- |
| First grass | 39,000 | 17 m | 137.6, 138.6 ms | 148.7, 149.1 ms | 11 ms |
| New, first version | 21,600 | 32 m | 137.7, 135.0 ms | 143.0, 143.5 ms | 5 to 8 ms |
| New, only near | 8,200 | 10 m | 132.1, 132.2 ms | 135.8, 134.0 ms | 2 to 4 ms |
| New, lusher | 18,300 | 10 m | 133.7, 130.7 ms | 141.5, 138.3 ms | 8 ms |
| New, round the player | 25,000 | 4 m from the player | 136.0, 136.7, 142.9, 140.1 ms | 141.7, 142.9, 145.3, 148.7 ms | 2 to 9 ms, 6 in the middle |
| New, closer | 17,400 | 2.6 m from the player | 149.4, 154.0 ms | 152.4, 155.4 ms | 1 to 3 ms |
| Now, at the feet | 15,300 | 1.4 m from the player | 157.1, 166.3 ms | 152.5, 162.7 ms | lost in the noise |

Before the light moved to the vertex shader it was 11 to 20 ms. On a street in Södermalm (18.0757,
59.3150) 21 tufts are drawn, on a verge.

`pnpm check`: ESLint 0 errors, types clean, Vitest 5,113 passed and 3 skipped. Playwright `@lean`: 12 passed. The full Playwright suite was not run.

Not timed on a phone.
