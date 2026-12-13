# Lamp shadow passes drew the whole city; the street-name lookup scanned every road

Date: 2026-12-13
Branch: `claude/deep-perf-1797193175` (open)
Worktree: none (in place)

## Scope

"Do a deep analysis of the game to find out the performance issues and fix them." Earlier
passes this week were all on build slicing, so this one looked at the rest of a frame as
well: the whole-build CPU profile, the main thread during play (dev and production builds,
in Chromium), what the GPU is handed each frame (every draw call counted by framebuffer and
program through a WebGL hook), the scene's meshes by vertex count, and allocation while
walking.

What the measurements said, before any fix:

- **Build CPU** (Nacka, Node, `--cpu-prof`): spread thin. GC is the largest single leaf
  (1.3 s of 9.4 s), then Clipper's wasm; nothing in `src/` over 2% self. Left alone; the
  slicing passes of the last few days are where that work went.
- **Main thread during play** (Chromium, SwiftShader, 480x360, Nacka at night): about 90%
  idle. The frame is bound by the GPU process (SwiftShader, about 4 s of CPU a frame
  across its threads), and that is mostly fill: antialiasing off halves it, shadows off
  takes a quarter off it. Production JS outside the build pump is a few ms a frame.
- **What the GPU is asked to draw**: 633 draw calls and 3.8 M vertices a frame while
  anything moves, of which 2.1 M were four 512x512 depth passes, one per lamp light, each
  drawing the same casters as the sun's 2048 map.
- **Periodic hitches**: `resolveCurrentStreet` ran 4 times a second on foot (and twice more
  on the bus) at 4.6 ms a call at Nacka and 9 ms at Sergels torg.

## Lamp lights' shadow passes now draw only what moves

`lampLightRig.ts` sets each lamp light's shadow camera to `LAMP_SHADOW_LAYER`, which only
the moving bodies carry, so the four lamps shade the player and the cars and not the city.
That never worked: three's `WebGLShadowMap.renderObject` tests each object's layers against
the **main** camera's, not the shadow camera's. The city's casters are merged meshes and
per-cell batches whose bounds meet any 26 m cone, so each lamp pass drew all of them.

`render/layeredShadowPasses.ts` wraps `renderer.shadowMap.render` (installed in the Canvas's
`onCreated`): lights whose shadow camera keeps the default layer render as before, by the
main camera's layers; every other mask gets its own call with the main camera's layers set
to that mask for the length of the call. Two details of three's `render` it has to work
round: each call clears `shadowMap.needsUpdate` at its end (so it is restored before each
group), and a change of map type is noticed only by the first call that sees it (so on a
type change every light goes in one call, as before). A test pins the line in three's
source the wrapper exists for, so an upgrade that fixes it upstream says so.

Measured in Chromium at Nacka by night, walking (the shadow map redraws every frame while a
caster moves):

| | before | after |
| --- | ---: | ---: |
| draw calls a frame | 633 | 386 |
| vertices a frame | 3.81 M | 1.76 M |
| each lamp pass | 36+14+12 draws, 524 k vertices | 2 draws, 3.5 k vertices |
| shadow pass JS a frame (dev build) | 5.6 ms | 2.0 ms |

SwiftShader's frame time did not move (it is fill-bound, see above). On a GPU the saving
is the draw submission on the main thread and the vertex work of four depth passes.

## The street-name lookup rejects roads by their box

`currentStreet.ts` measured every segment of every road in the snapshot with `Math.hypot`,
then lower-cased every label's category, on every question. It now keeps each road's XZ box
in a `Float64Array` per snapshot's roads array, skips a road whose box is farther off than
the best distance so far (strictly farther, so ties still go to the later road as before),
and filters the street labels once per labels array. Both caches are `WeakMap`s keyed by
the array, and also check its length, in case an array is ever added to after it was asked
about (a test covers that).

On real data (400 points round each place, old and new run side by side, **0 answers
differ**): Sergels torg, 21,877 roads, 9.1 ms to 0.08 ms a call; Nacka, 5,532 roads, 4.8 ms
to 0.023 ms. The first call of a snapshot pays for the boxes, about one old call's worth.

## Trade-offs and things left undone

- **The sun's shadow map redraws every frame while anything moves**, and five times a
  second from the clock even when nothing does (`applyTimeOfDay` marks it stale on every
  200 ms step). Caching the static casters' depth and drawing only the movers over it each
  frame would take most of the remaining shadow cost; it means copying a depth texture and
  suppressing the clear inside three's pass, so it is left as a follow-up. Redrawing less
  often for the clock was ruled out: a 0.3° step already moves a 20 m building's shadow tip
  about 0.4 m at a 30° sun.
- **MSAA under SwiftShader** is half of every software-rendered frame. That is SwiftShader,
  not the game; on a GPU, 4x MSAA at this resolution is cheap. Nothing changed.
- **The whole App re-renders about nine times a second** (the clock's 200 ms step and the
  HUD's 250 ms speed and fps). In the production build that is a few ms a second, so left.
- Single big meshes with no per-cell split (pavements 115 k indices, the steel railings'
  beams 193 k, tunnel parapets 138 k, road paint 143 k at Nacka) are never frustum-culled.
  Fine on a GPU; noted for a hardware capture.

## Verification

```
pnpm vitest run tests/world/render/layeredShadowPasses.test.ts tests/game/currentStreet.test.ts  # 2 files, 10 tests
pnpm typecheck   # clean
pnpm check       # lint and typecheck clean; 340 files, 3976 tests passed, 3 skipped
```

The measurements above came from a throwaway Playwright script against `vite` and
`vite preview` that hooked `WebGL2RenderingContext`'s draw calls, read `/proc` for each
Chromium process's CPU time, and took CDP CPU and allocation profiles. It is not committed.

## Follow-ups

- Static-caster depth cache for the sun's shadow map (above).
- A hardware capture (`pnpm perf:baseline -- --hardware`) to rank fill against vertex and
  draw-call cost; every number here is SwiftShader's.
