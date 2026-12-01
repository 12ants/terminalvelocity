# Performance is the default, and the first world loads in half the time

Date: 2026-11-29
Branch: `ccr-7dfc89e2-d5z334` (open)
Worktree: none (in place)

## Scope

"Make the game perform better, for much faster loading times and much higher fps count
(make performance mode the default)." Asked, and answered:

1. Performance becomes the default quality, and a Balanced stored under the old default is
   moved onto it once (the choices were that, or keeping stored choices).
2. What Performance may trade for frame rate: a 16 m ground grid, Lambert lighting on the
   ground layers, and a closer fog, all three; Balanced and High keep today's look as
   options. (Offered and not picked: nothing but lossless work.)
3. Load time: no drawing under the loading curtain, a smoother first frame, and compressed
   models. (Offered and not picked: caching `/worldcache/` in the service worker.)
4. Verification: `pnpm check` and the `@lean` slice, not the whole e2e suite.

## What a frame and a load cost, before anything changed

Measured on this container (4 cores, headless Chromium, SwiftShader), production build
served by `vite preview`, 1280x800, nothing stored, so on the defaults (Balanced, Hills
Real). Software WebGL is slow in absolute terms; the proportions are what carried the
decisions.

- **A frame was 2.1 million triangles in 306-376 draws, at 0.5-0.6 fps.** Hiding the
  world's group took a frame from ~770 ms to 50 ms, and no one layer held the cost:
  landuse ~220 ms, the street layer ~170, roads ~150, water ~120, buildings ~50.
- **The ground was nine tenths of the vertices.** Every layer lying on the ground is cut
  on the elevation grid's triangles (`latticeDrape.ts`), so over real elevation the landuse
  was 783 thousand triangles against 79 thousand on the flat world, the road surface 302
  against 34, the ground mesh 346 against 37.
- **Shading was about half of the rest.** Giving the world's meshes one `MeshBasicMaterial`
  took a frame from 833 ms to 367 ms.
- **The curtain lifted at 22-26 s.** The snapshot's data was in at 2.8 s; the build ran to
  15-17 s; then the first frame of the finished world took 6.7 s. In the build window the
  build's own JavaScript was 3.7 of 10.8 s: the rest went to drawing, every animation
  frame, a half-assembled world nobody could see, whose software rasteriser shares the
  four cores with the build.

## 1. Performance by default (`renderOptions.ts`)

`DEFAULT_RENDER_OPTIONS.quality` is `'performance'`. `RENDER_OPTIONS_REVISION` is 2: a
Balanced stored with no stamp, or with the stamp the Hills move wrote (1), is read as
Performance; one saved since carries 2 and stays. The Hills rule now reads "stamp below 1",
so a Flat stamped by yesterday's build, a choice, is not moved onto Real by the new stamp.
High was never a default, so it always stays.

`threeWorld.test.ts` described the world at Balanced without saying so; it now says so,
through a `TEST_RENDER_OPTIONS` its world factory applies, and the tests about Performance
set it themselves as before.

## 2. The 16 m ground grid (`elevation.ts`, `elevationSource.ts`, `nackaRuntime.tsx`)

`groundCellSizeFor(options)` is null at Hills 0, `COARSE_ELEVATION_CELL_SIZE` (16 m) at
Performance and `ELEVATION_CELL_SIZE` (8 m) otherwise. The grid belongs to the snapshot:
the sampler, the physics' ground and every draped layer read the same one, and the builders
already took `cellSize` off it rather than off the constant. So it goes where Hills already
went: `wantsGround` became `groundCellFor`, the snapshot cache key carries the grid
(`:ground16`; 8 m keeps the bare key, flat keeps `:flat`), the preload ahead of the player
asks for the same one, and `applyRenderOptions` loads the place again when the grid a tier
wants is not the one loaded. Hills down to 0 still loads nothing.

The prefetch script ships the tiles both grids reach (a coarser grid snaps further out and
smooths over a wider apron); for the shipped areas that is no new tile.

On its own at Performance, measured: 2.14 M to 0.76 M triangles a frame, +40% frame rate.
Hills read gentler at 16 m; nothing else moves.

## 3. The closer fog (`renderOptions.ts`)

Performance's skyline 650 m to 450 m. The fog is tied to it (`fogDensityFor`) and the fog
culls the ground's tiles by view depth (`fogCull.ts`), so the ground drawn shrinks with it.
The ground layers still reach 1200 m: three's fog goes by view depth, and with the 95°
field of view the edges of the screen see ground at about twice the fog's depth, so cutting
their reach to the sight line plus the restream drift would have opened gaps at the sides.

## 4. Lambert on the ground (`worldMaterials.ts`, `shaderLighting.ts`, `pavements.ts`)

`EffectiveRenderQuality.simpleLighting`, on at Performance only, makes the ground mesh, the
landuse and the pavements `MeshLambertMaterial` through `groundSurfaceMaterial`. Lambert's
fragment shader has the chunks the lamp pools and the paving hook into (`common`,
`lights_fragment_end`, `color_fragment`, a `material.diffuseColor`), so both carry over
unchanged; it takes the same colour, vertex colours, normal map and dithering. What goes
is the specular term of surfaces at roughness 0.93-1. The roads already shade themselves;
the water keeps its glint. The surface patterns are physically shaded only, and no tier
draws them with simple lighting.

## 5. Nothing drawn under the curtain (`nackaRuntime.tsx`)

A second `useFrame` at priority 1 does the drawing R3F did by itself, and skips it while
`drawWorldRef` is false: from a non-streaming load's start to its build's end (or its
failure). Under the curtain the canvas is under the black opening veil, or on the title
screen under the title's 85% backdrop over a world not there yet, so nothing visible
changes; the canvas keeps its last picture. The frame loop itself still runs.

## 6. The first frame (`programPrimer.ts`)

Its JavaScript was mostly three asking each program, on first use, how its link went and
where its uniforms are: 1 765 uniform lookups and 407 ms in `getProgramInfoLog`, which is
synchronous and waits for the GPU side. The warm-up and the curtained build now ask it a
few programs a tick (4 ms), and in play the frame asks only of programs the driver says
are linked, so a frame never waits on one. Over three alternating runs each, the curtain
lifted at a mean 11.1 s against 11.8 s without it, and the first frame was ~4.1 s against
~4.5 s.

The rest of that frame is the GPU side: 23 MB of buffers uploaded and, under SwiftShader,
its draw routines compiled on the first draw. three has no public call that uploads a
geometry without drawing it; that is left (below).

## 7. The models (`gltfLoaders.ts`, `scripts/compress-models.mjs`)

| Model | Before | After |
| --- | --- | --- |
| `gta/boxman.glb` (loaded at start) | 757 KB | 318 KB |
| `gta/car.glb` | 619 KB | 116 KB |
| `gta/heli.glb` | 477 KB | 80 KB |
| `gta/airplane.glb` | 458 KB | 103 KB |

Cloudflare does not compress `model/gltf-binary`, so this is what is downloaded. Every
step leaves the node tree as it was, since the vehicles find seats, entrances and colliders
by name and extras and size a collider by its node's scale: no quantization (it rewrites
node transforms), no joins, empty leaves kept. Accessors, textures and materials deduped;
animation keyframes on a straight line dropped; textures to WebP; geometry and animation
through meshopt's filters (floats stay floats, normals 8-bit octahedral, rotations 16-bit).
Compared against the originals: node names, extras and transforms equal (to 1e-6),
positions and UVs exact, normals within 0.012, clips the same length, rotations within
0.044° and translations within a millimetre. `gltfLoader()` has the meshopt decoder; the
vehicle tests parse the GLBs through it. The script refuses a model already compressed, so
the loss never compounds; the originals are in git history.

## Before and after

Same container and setup as the "before" section, nothing stored. Each line is one
change on top of the one before it; frame rates after a settle of 8-25 s, and
under software WebGL the render budget's resolution scaling moves them by tens of percent
between runs, so read them as a trend.

| Build | Triangles a frame | Frame rate | World built | Curtain lifts |
| --- | --- | --- | --- | --- |
| Before (Balanced, Real hills) | 2.14 M | 0.5-0.6 fps | 15.5-17.1 s | 22.4-25.9 s |
| Performance tier alone | 0.86 M | 1.2 fps | 13.4 s | 17.6 s |
| + 16 m grid | 0.76 M (Balanced) | 1.7 fps | 11.1 s | 15.0 s |
| + Lambert, 450 m sight line | 0.53 M | 2.3 fps | 11.1 s | 14.6 s |
| + nothing drawn under the curtain | 0.53 M | (resolution re-scaling) | 4.8 s | 8.4 s |
| + programs primed, 3 runs alternating with and without | | | 6.1-6.4 s | 10.6-11.6 s (11.8 without) |

The last line ran during a slower stretch of the container (the same build without
priming came in at 11.4-12.0 s there). Bytes before the curtain: 10.0 MB, the same, since
the boxman (318 KB) is the only recompressed model the start loads and the measured runs
counted uncompressed bytes from `vite preview`; on the deployment the GLBs are sent as
they are, so the 439 KB saved there is saved on the wire.

A final alternating run of the old and the new build, on an idle machine, is still to come
and will replace this table's first and last rows.

## Trade-offs and things left undone

- **Everything above is SwiftShader.** No hardware baseline exists still; on a GPU the
  triangle and shading savings are smaller in proportion, the draw-call count (about 220 a
  frame now) matters more, and the curtain change matters less.
- **Switching between Performance and Balanced or High now loads the place again**, as
  Hills does, because the ground grid changes with it.
- **The landuse is a draw call and a material per polygon** (about 480 in view at Nacka):
  the largest lossless frame saving left, and the one that matters most on a GPU.
- **The first frame is still one long frame** (above).
- **`perf:baseline`'s scenario names** say `initial-balanced` for a tier that is no longer
  the default; left, since the names are in stored reports.
- The whole e2e suite was not run (asked not to); the vehicle boarding spec was, for the
  models.

## Verification

```
pnpm check            # lint, typecheck clean; Vitest 270 files, 3228 passed, 3 skipped
pnpm test:lean        # check as above; @lean 7 passed, 2 failed (load-path, tunnels):
                      # both fixed in graphics-options' commit, see its log
playwright test e2e/gta-vehicle-interaction.spec.ts -g "Sedan animates"   # 1 passed (3.0m)
```

The models compared numerically against their originals (node names, extras and transforms,
vertex data, clips: section 7) and seen in the sedan spec's screenshots: the car textured,
its door opening, the boxman walking out of it.

## Follow-ups

- Merge the landuse per tile and colour (`docs/todo/performance.md`).
- Upload a staged world's buffers before the swap (`docs/todo/loading-and-streaming.md`).
- A hardware capture of the new default, `pnpm perf:baseline -- --hardware`.
