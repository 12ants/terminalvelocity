# Grass blades round the player, bent by a wind that changes

Date: 2026-11-29
Branch: `ccr-bb8d4f9f-ld720h` (open)
Worktree: none (in place)

## Scope

"Make grass details in a very performant way (maybe with variable wind)." Asked where in the
game they most wanted to notice it; the answer was to carry on, so these were my calls:

1. Real blades, but only close to: geometry within about 20 m of the player, where under
   the PS2 look a blade is still a pixel or more. Further out the grass stays the colour
   pattern of the last session, and the wind shows there as gusts rolling across a meadow's
   colour.
2. A wind for the whole world, wandering in direction and rising and falling over a minute
   or two, as a pure function of the animation clock.
3. Everything placed on the GPU from a small grid the CPU keeps up to date a strip at a time,
   so nothing per blade is uploaded as the player moves. Off at the performance tier.

## 1. The wind (`render/wind.ts`)

`windAt(seconds)`: a direction wandering up to about half a radian either side of a
north-easterly (Stockholm's prevailing wind is from the south-west), a strength between
nearly still and a strong breeze, each a sum of two slow sines with periods no multiple of
each other (173 and 61 s, 97 and 37 s), and the gusts: the surface noise tile carried
downwind. How far they have travelled is the integral of their speed, which rises with the
strength, worked out in closed form, so it is a function of the clock like everything else
that animates (`setAnimationTime`), never an accumulator. They travel along the prevailing
direction rather than the wandering one: a pattern carried along a turning direction swings
about the origin the further it has gone. The drift is wrapped to the noise tile and the
flutter phase to a turn, so neither costs the shader precision after an hour's play.

One set of uniforms (`getWindUniforms`), held by reference by every material that moves
with the wind; `refreshAnimation` writes it once a frame.

## 2. The grass field (`terrain/grassField.ts`)

A 128 by 128 grid of half-metre texels round the player: the ground's height, how tall the
tufts stand, how many stand, and their colour. Wrapped round on itself (texel `ix` lives in
column `ix mod 128`), so when the player moves only the strip coming into the square is
worked out; the textures wrap the same way, and the shader reads a world position straight
off them. A new strip is emptied at once, so a texel not yet worked out holds no grass rather
than another place's. Worked out nearest first, a millisecond a frame while nothing is
building and a fifth of one while something is (`pump`, before the build), so a new square
grows outward from the player. The heights are half floats measured from the ground near
the player, re-measured once it has climbed 16 m from it, so they keep their centimetres on
a hill.

## 3. What grows where (`terrain/grassGround.ts`, `SurfacePattern.tufts`)

Each surface pattern now says how tall its tufts are and how many stand
(`SurfacePattern.tufts`): a mown lawn 10 cm, rough grass 18, a meadow 36, reeds 45; a wood a
few in the clearings, rock a few in its cracks, a beach none. A lawn's patches (the yards,
the bare ground) grow a lawn's blades where the pattern paints lawn, fewer toward the city.
Nothing grows on a road or path (with 20 cm to spare), the paving, a square, a building,
water, a tunnel cutting, the track or a pavement. The polygon drawn on top decides where two
overlap. The colour is the ground's at that point as its pattern paints it, worked out on the
CPU from the same noise tile (`surfaceNoiseAt`, `surfaceColorAt`), so a tuft in a dry patch
is straw and one in a damp hollow dark. A world build files its polygons for this a few
hundred a slice.

## 4. The blades (`terrain/grassTufts.ts`)

A blade is one triangle, and none is placed on the CPU. Each ring is a fixed lattice of
slots; the vertex shader wraps a slot onto the lattice cell of its residue nearest the
player, so tufts stay where they are in the world as the lattice slides under them. From the
field it reads the ground, the height, the density and the colour; a blade's turn, lean and
height in its tuft are hashed from its cell.

- **Two rings**: three fine blades a tuft every 30 cm out to 8 m, then two blades twice as
  wide every 60 cm out to 21 m, crossing over by thinning one as the other fills in. A tuft
  grows up out of the ground over a band of its threshold rather than appearing.
- **The wind**: pressed downwind by the gust over it, fluttering about that, a lawn's short
  blades stiffer than a meadow's; a bent blade's tip comes down as it goes over, and catches
  the light in a gust.
- **Lit as the ground is**: straight up on both faces, receiving shadows and the lamps' pools,
  darker at the root and lighter and warmer at the tip than the ground it stands in, so it
  reads against it without changing what colour the ground reads as from further off.
- **Under the PS2 look** a near blade is three pixels wide at 5 m and a far one two at 10 m.

Two draws and one program. Outside every rebuild, like the skyline; added to the scene when
the first build goes in, compiled with that build's layers.

Three draws a standard material over a geometry without normals flat-shaded, with a normal
per face out of the screen derivatives (a blade lit edge-on), so the geometry's `normal` is
the slots' own buffer, which the shader never reads.

## 5. Gusts on a meadow (`surfacePattern.ts`' sway)

`SurfacePattern.sway`: how plainly the gusts show on a surface's colour, 1 on a meadow, 0.9 on
farmland, 0.5 on rough grass, none on a mown lawn. A gust lightens it, rolling downwind, the
paler side of long grass pressed flat: the wind where the blades are too far off to be drawn.
One fetch, in a branch only surfaces with sway take.

## 6. A forced buildings layer that never went in (`threeWorld.ts`)

Not the grass's, found by it: the `@lean` slice's rails test (`e2e/tunnels.spec.ts`, resumed
on foot by the mainline 400 m from the start) failed on this container, on main's code as on
this branch's. The world log showed the buildings layer round the player started and
abandoned 122 times in 90 s, "budget or signs changed, replacing one in flight". The flag that
asks for a layer whatever the near tier (a render budget change, a sign come or gone) was
only cleared when a layer went in, so every visibility check, four a second, replaced the
layer in flight with another; on a machine where one takes longer than a quarter second
none ever went in, and the street layer waiting behind it (the rails and sleepers) never
started. The last session's container was fast enough to finish one between two checks.
Now the job that starts takes the flag up, and gives it back if it is abandoned for anything
but another buildings layer. The same in the tail of a full rebuild, which ran its forced
layer with the flag still set.

## 7. Cost

A throwaway page drawing two full-screen layers of ground and a field of grass standing to
the horizon in front of the camera, at 448 lines under SwiftShader (the worst case: a meadow
filling the screen). Times are per frame and comparable only within a row's container:

| Version | Grass | No grass |
| --- | --- | --- |
| First cut: rings to 10 and 24 m, three blades a tuft (104k vertices) | 82-88 ms | 49-53 ms |
| Tufts that are not standing skip the wind, colour and trig | 81-82 ms | 49-52 ms |
| Rings to 8 and 21 m, two blades a tuft in the outer (59k vertices) | 70-71 ms | 51-52 ms |

Under SwiftShader the blades cost about as much for their vertices as for their pixels, and
a vertex about the same whether its blade stands or not (zero-height tufts with a trivial
material still cost 11-14 ms of the first cut's 33), so the vertex count is what was tuned.
Two things that did not help, and were taken out:

- **Culling the lattice in blocks** (4 by 4 a ring, each hidden when out of view or out of
  reach): it hid a third of the vertices and saved nothing measurable (94-96 ms either way on
  the second container), since what is behind the camera is clipped before it costs much,
  and on a GPU sixteen draws a ring cost more than they would save.
- **Lambert instead of standard lighting** for the blades: 2 to 8 ms, within the noise, for
  blades lit differently from the ground they stand in.

In the game, at the default settings, under SwiftShader, at the woods and open ground 220 m
from the start: two alternating runs with the grass and two without gave 1513/1521 against
1507/1493 ms at eye level over the grass, 1442/1387 against 1361/1462 ms looking along the
ground from 3 m, and 1722/1791 against 1722/1761 ms from 45 m up: within the noise of the
headless frames. On a GPU it is two draws of 59k vertices and some thin triangles.

Building: the field's sampler takes about 5 µs a texel, 165 ms of work for the 33k texels a
new build asks for (its ground, then its street layer's pavements). Given a millisecond of
each frame's four of build budget, it held up the builds a slow machine waits on: at the
rails spot under SwiftShader the buildings layer round the player took 7.3 s against 3.8 s
with no fill, and the street layer 70 s against 54. So it gets a millisecond only while
nothing is building and a fifth of one while something is, which keeps up with a runner:
57 s for the same street layer. `pnpm perf:build`'s second and third builds, which run
while the grass fills, took 2458/2392 ms against main's 2371/2332 on the same container
(with the millisecond); the first, which runs before there is any ground to fill,
3524-3685 against 3623.

## Trade-offs and things left undone

- **The grass follows the player, not the camera.** In the freecam, or in a camera mode far
  from the body, the blades are round the body.
- **Nothing pushes the grass aside**: a body walking through a meadow does not part it.
- **A street layer's pavements change the whole field**: each one rebuilt (every half
  kilometre or so) asks every texel again, 80 ms of work over a second of frames.
- **The rails test is still slow on this container**: with the fix in section 6, the street
  layer at its spot takes about 55 s of wall time to go in under SwiftShader, with the grass
  or without it (switched off entirely, it failed the same), against the test's 60 s. The
  full rebuild a resume starts is built round the start, not the resumed spot, so the
  buildings and street layers there are built again after it; that is main's, and left.
- **The flowers of the surface pattern still lie flat** under standing blades; seen low they
  are the same smear as before.
- **Trees do not move in the wind.**

## Verification

```
pnpm check        # lint, typecheck clean; 265 files, 3151 tests passed, 3 skipped
pnpm perf:build   # street fingerprints eca497f1 as main; the world's 9d835c7f, its grass
                  # meshes being new: without them 7867d801, main's
pnpm test:lean    # the @lean slice, twice on this container:
                  #   with the grass alone: 8 passed, 1 failed (the rails test, 9.8 min)
                  #   with section 6's fix: 7 passed, 2 failed (9.3 min): the rails test,
                  #   and app-smoke, first in the run, its opening not lifted in 40 s;
                  #   app-smoke passed alone right after (2.2 min), as in the first run
```

The rails test (`e2e/tunnels.spec.ts:56`) fails on this container with main's code too, and
with the grass switched off entirely; see section 6 and the trade-offs.

In-game screenshots by the freecam (`__NACKA_TUNNELS__.lookFrom`) at the woods and open
ground near the start (18.17674, 59.31134), at the player's camera, eye height and half a
metre, two seconds apart for the wind. The shader compiled without errors in the browser.

## Follow-ups

- Bodies parting the grass (the player's position is already a uniform).
- Trees swaying with the same wind.
- Refill only the texels near a pavement that came or went when a street layer changes.
