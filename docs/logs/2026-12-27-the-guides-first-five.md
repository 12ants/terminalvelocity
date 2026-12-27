# The guide's first five: hidden ground, smaller lists and models, one pass less, plainer railings far off

Date: 2026-12-27
Branch: `claude/project-thread-5hts0t` (open)
Worktree: none (in place)

## Scope

"Do most critical optimizations listed in the document and save it to docs", with
[the deep dive and optimization guide](../performance/2026-12-27-deep-dive-and-optimization-guide.md)
attached. Read as its five P0 items, and saving the guide itself.

## 1. The chip can pass over hidden ground again

Everything lying on the ground wrote its own depth, which switches the early depth test off.
The guide wants the pull moved to the vertex shader. `depthBias.ts` records why it is not
there: a slope is not known per vertex, and large triangles came to flicker. So the pull stays
per pixel, and the shader promises instead that it only ever moves a pixel one way:
`layout( depth_less )` from `EXT_conservative_depth`. The vertex shader hands over a depth a
quarter nearer (`EARLY_DEPTH_SHARE`), more than any pull, and the fragment shader takes it back.
Without the extension, or under the logarithmic depth, it draws as before.

`#extension` has to come before three's own lines, which `onBeforeCompile` cannot reach, so
`enableConservativeDepth` puts it in as the source is handed to WebGL.

Walls, plinths and the skyline are drawn first (`WALLS_RENDER_ORDER`), so there is something
for the ground to be hidden behind.

## 2. Inspection records as runs

One reference per triangle became one per run of triangles (`FaceRecords`), found by a binary
search when something is inspected.

## 3. Models without Draco

`winnebago.glb` was the only Draco model. It is meshopt now, and `DRACOLoader` with its five
decoder files (1.28 MB in the guide's count) is gone.

| Model | Before, raw / Brotli | After |
| --- | --- | --- |
| `car_dmc_delorean_1981.glb` | 297 / 233 KB | 90 / 65 KB |
| `car_toyota_ae86.glb` | 436 / 329 KB | 311 / 292 KB |
| `winnebago.glb` | 187 / 140 KB | 312 / 166 KB, but needs no decoder |

The guide's `vercel.json` rule was not needed: the live site already sends `.glb`,
`.ground-*.bin` and `.pbf` with `content-encoding: br`. `horse.glb` is left: 10.6 KB over the
wire would become 13.1.

## 4. One pass less when it matters

Performance goes without bloom and aberration. Both can be switched on again there, and leaving
the tier brings back their defaults. On any tier the aberration is the first thing given up,
at the first step the render budget takes down; bloom goes at 0.7 as before. Film grain stays,
since it is a few sums in a pass that is there anyway. Options revision 15.

## 5. Plainer railings far off

A guardrail's beam lost its end caps, which nobody sees (36 to 20 triangles), and is 6 far off, as is a
panel. "Far off" is a tenth of a picture line of detail, about 120 m at 448 lines (`FAR_SIZE`).
`viewRuns` swaps the geometry of a whole cell once nothing in it is near, so there is no extra
draw call. What is shrunk to nothing is no longer drawn or cast.

## Measured

Software rendering (SwiftShader), 640x360, fixed resolution, four directions from one spot,
median of 15 frames. Frames here vary by several ms from run to run.

| Where, direction | Before: ms / triangles / calls | After |
| --- | --- | --- |
| Nacka 1 | 85.9 / 111,598 / 125 | 77.7 / 88,298 / 123 |
| Nacka 2 | 69.1 / 67,096 / 107 | 74.2 / 67,096 / 107 |
| Nacka 3 | 76.4 / 70,013 / 100 | 73.7 / 66,581 / 98 |
| Nacka 4 | 95.9 / 128,235 / 127 | 84.1 / 89,583 / 122 |
| Sergels Torg 1 | 102.4 / 146,053 / 111 | 104.7 / 143,691 / 110 |
| Sergels Torg 2 | 110.4 / 183,939 / 122 | 111.4 / 133,151 / 117 |
| Sergels Torg 3 | 110.2 / 154,414 / 123 | 98.2 / 104,346 / 119 |
| Sergels Torg 4 | 90.3 / 90,187 / 128 | 93.8 / 87,095 / 127 |

Up to a third fewer triangles where railings are in view. The conservative depth itself made
no difference in software (Nacka with the extension hidden: 79.9, 73.4, 73.2 and 85.3 ms); its gain can only be seen
on a real chip. Build times at Sergels Torg were too uneven to claim anything (11.4 and 10.0 s
before, 13.3 and 9.0 after).

The built world at Sergels Torg has the same fingerprint before and after, railings left out.
Photos from Nacka and Sergels Torg, and of railings from 40 to 200 m, showed no visible
difference but passing clouds and the sun having moved.

## Trade-offs and things left undone

- Performance has no glow around lamps and no color fringes unless they are switched on.
- The guide's shadow clamp is not built. At a low sun the shadow map's box reaches hundreds of
  meters along the ground, so a clamp at 120 m would drop shadows in sight. three already leaves
  out the cells the shadow camera does not see.
- The aberration is not folded into the last pass: that was measured 12% slower on 2026-12-26.

## Verification

```
pnpm lint       # 0 errors, 449 warnings (all from before)
pnpm typecheck  # clean
pnpm test       # 459 files, 5117 passed, 3 skipped (one stub shader fixed after the full run, its file run again)
@lean           # 12 passed
```

## Follow-ups

- Read a new speed test from a phone whose Device line says `reversed depth`, and compare it
  with those of 2026-12-27.
- The guide's P1 to P3 (`docs/todo/performance.md`).
