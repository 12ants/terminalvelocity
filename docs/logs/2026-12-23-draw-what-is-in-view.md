# Only what is in view is drawn

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Improve performance further", after automatic quality: make the frame itself cheaper.

## What a frame was spent on

Measured at an iPhone 13's upright size (263x448 drawn) on Balanced with automatic quality off.
Rendered at a hundredth of the pixels, a frame still took a third to a half of its time, so
much of it was vertices. Of 716 000 triangles at Skeppsholmen, some 300 000 were tunnel parts
and 140 000 road paint, each layer one mesh as wide as the snapshot and so never culled.

## Tiles

`tiledMeshesJob` in `threeWorld.ts` cuts those layers with `splitGeometryByTilesJob` and files
the tiles for the fog cull, as the ground, roads and rails already were: the tunnels' parts,
the paint, and the fallback water once it is cut round the tunnels. The pavements round the
player are tiled for the view alone. The flat world keeps its single meshes.

## The remainder

Tiles too sparse for a draw call all went into one remainder mesh, which was then the largest
thing drawn: 38 000 triangles of streets with 1% of them in view. Sparse tiles are now gathered
in squares of 2, 4 and 8 tiles a side first.

## Railings

A batch of railings held every section of every road that came within reach, a motorway's
whole length included: 136 000 triangles of beams round Kungsgatan. `railingCells` files the
sections in 192 m squares, a batch each. Their prop ids come from where they stand, so a
knocked-over section is still remembered.

## Sky

The dome was drawn first and shaded behind the whole city. It is now drawn after the other
opaque surfaces, on the far plane, and writes no depth of its own, so covered pixels can be
rejected before the clouds are worked out.

## Trade-offs and things left undone

- More draw calls, 12-23% in the two places measured. Raising the tiles' minimum gives some back.
- The logarithmic depth buffer still makes every other surface shade pixels that end up
  covered. Replacing it is the next large saving, and touches every depth bias in the game.
- Nothing was measured on a real phone or GPU.

## Verification

One frame redrawn with the simulation idle, SwiftShader, iPhone 13 upright, noon:

| Place | Triangles | Draw calls | Frame |
| --- | --- | --- | --- |
| Skeppsholmen (18.0835, 59.3249) | 716 000 to 306 000 | 181 to 202 | 308-339 to 212 ms |
| City centre (18.0649, 59.3326) | 1 162 000 to 598 000 | 307 to 378 | 333-339 to 285-304 ms |

The centre was timed twice each way with 25 frames a time, the median given, because single
runs ranged from 257 to 362 ms.

The frames before and after differ only in what moves: clouds, water, the idle character.

```
eslint .                       # 0 errors, 308 warnings
tsc --noEmit -p .              # clean
vitest run                     # 359 files, 4210 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```

## Follow-ups

In [`docs/todo/performance.md`](../todo/performance.md).
