# The skyline drawn in blocks

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

The last item left by [the pass before](2026-12-23-no-tunnels-or-paths-by-default.md): the
skyline's 36 draws of one material.

## What changed

A skyline cell averages 540 vertices, 144 cells in all in central Stockholm.
`buildings/skylineBlocks.ts` copies the cells only the skyline covers into a mesh per four by
four of them, one block a pump once no cell is waiting to be built. A cell taken over by the near
tier or rebuilt leaves its block at once, its triangles flattened there. The cell's own mesh
stays, off the graphics card and on a layer no camera looks at.

`BatchedMesh` was not needed: the cells are too small to be worth culling one by one, and plain
meshes work where `WEBGL_multi_draw` is missing.

## Trade-offs and things left undone

- The saving in script is far less than the tenth of a frame that hiding the skyline had
  suggested: draws in a row with one material are the cheapest there are. What the browser's
  graphics process and the driver save for each draw is not in these figures.
- The merged arrays are kept beside the cells', about 14 MB in the city centre.

## Verification

Central Stockholm at night, measured as in the pass before, before and after:

| | Median script | Draws |
| --- | --- | --- |
| Standing | 3.3 to 3.3 ms | 196 to 169 |
| Walking | 4.1 to 4.0 ms | 199 to 175 |
| Driving | 5.3 to 5.1 ms | 251 to 224 |

Those differences in script are within what two runs differ by. Eight views over the roofs draw
28 to 55 fewer each and match picture for picture (0.18% of pixels at most). Not measured on a
phone.

```
eslint .                       # 0 errors, 323 warnings
tsc --noEmit -p .              # clean
vitest run                     # 368 files, 4289 passed, 3 skipped
playwright test --grep @lean   # 11 passed, in two shards side by side
```
