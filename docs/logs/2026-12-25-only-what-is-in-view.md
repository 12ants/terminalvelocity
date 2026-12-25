# Draw only what is in view: lighter woods, half the triangles

Date: 2026-12-25
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

"Make the forests and wood areas more lightweight", and then "optimize performance". Automatic
quality is off by default since today, so the full picture is what has to be fast.

## The far trees are gathered (`props/farTrees.ts`)

The trees near the player are already a copy of those in view (`nearTrees.ts`). The far ones,
out to the haze, were not: a cell is 512 m a side, and the few cells the camera sees any of were
drawn whole. In a wood on Djurgården they were 61 000 of 165 000 triangles, the most of any layer.

They are now copied out of their cells into one batch a shape: past the near trees' edge, short
of the opaque haze, inside the view. A wood is also thinned with distance, from 140 m to 40% of
its trees at 420 m, and those left are drawn wider by what is missing. A tree shrinks away over
some fifty metres rather than going whole. Trees outside a wood are never left out. 16 000
triangles there now.

## Everything else that stands still, the same way (`render/viewRuns.ts`)

Counted triangle by triangle, eight in ten of the 213 000 and 221 000 drawn at two places in the
city were behind the camera, beside the view or past the haze. Smaller tiles would leave them
out, for more draws, which cost a phone as much.

So a merged mesh's triangles are taken in runs of 16 in the order they lie, each with a box, and
the renderer is given an index of the runs in view. It is written again when the camera has
turned 12 degrees or moved 16 m (`render/viewWatch.ts`), with a margin that lasts until then.

- **The order is the mesh's own.** Sorting triangles into cells would hug the view closer, but
  coplanar ones are painted over each other by order.
- **Only during a render.** The meshes get their whole geometry back after it, since the
  inspector looks records up by triangle.
- **Shadows are cast whole.** A caster's index holds everything after what is in view, and the
  shadow map draws that.
- **Rows of one model** (lamp posts, signals, piers, bins) have their instances sorted, those in
  view first, with what each is told (a broken lamp) along with it.
- **A mesh is measured one a frame**, after it is on screen, so nothing is added to a build.
- With that, **tiles can be larger**: 1 024 m for ground, landuse, roads and the road surface
  (384 and 512 before), 512 m for pavements (128). That is where the fewer draws come from.

## What it gave

| Place | Triangles | Draws | Frame in software WebGL |
| --- | --- | --- | --- |
| Hornstull, 18.0343, 59.3153 | 213 000 to 105 000 | 180 to 161 | 61.6 to 52.3 ms |
| 18.0686, 59.3326 | 221 000 to 99 000 | 160 to 140 | not timed |
| Djurgården wood, 18.1330, 59.3275 | 162 000 to 61 000 | 114 to 112 | 67.6 to 53.8 ms |

The city's "before" already has the lighter far trees in it. Old and new were drawn in turn, 6
rounds; turning all the time gave 63.5 to 56.2 ms and 62.9 to 48.2 ms. The processor's own part of
a frame did not change (1.7 to 1.8 ms and 1.2 to 1.3 ms). Picking again over 220 000 triangles
takes about half a millisecond on this machine, once every several frames.

Pictures of old and new from the same spots differ in clouds and passing traffic only.

## Trade-offs and things left undone

- An index buffer a mesh more, and a copy of each row of instances, in memory.
- At a low automatic quality the paint's reach goes by tile, so with larger tiles it is drawn
  further than before there; what is out of view of it is not.
- Software WebGL spends its time on pixels, a phone more of it on triangles and draws. Not timed
  on a phone.

## Verification

```
eslint         # 0 errors
tsc --noEmit   # clean
vitest         # 431 files, 4822 passed, 3 skipped
playwright     # @lean, 12 passed
```

The whole Playwright suite was not run.

## Follow-ups

- A speed test report from a phone, to see what is left.
