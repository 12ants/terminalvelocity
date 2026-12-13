# Fewer draw calls: landuse drawn together under the patterns, lamps and trees in 256 m cells

Date: 2026-12-13
Branch: `claude/fps-*` (open)
Worktree: none (in place)

## Scope

"Do more optimizations so the average fps count is higher." The container renders with
software WebGL (a frame takes 1-5 s), so fps itself cannot be measured here. Asked which to
go after; the answer was draw calls and triangles, per-frame JS, and the shadow pass. What can
be verified is the renderer's own counts (`renderer.info`, through `?perfCapture=1`'s bridge)
and a JS profile.

## Findings

- **Per-frame JS is not the cost.** A 20 s CPU profile of the real app: 72% idle, the rest
  nearly all shader link waits (`getProgramInfoLog`, `getShaderInfoLog`); the game's own JS
  is under 2%. Nothing to cut there until a GPU capture says otherwise.
- **The shadow pass is already baked** (`shadowMap.autoUpdate` off; redrawn on a world
  change, a recentre, or a moving body). It redraws every frame while a car moves, 85 calls
  and 143 k triangles in view at Nacka. Left alone: halving it needs a static/dynamic split of
  the map, which is a larger change than this one and cannot be checked here.
- **Draw calls are what can be cut and counted.** At Nacka in view: 380 calls, 154 of them
  `world:parks`, one per landuse polygon.

## What changed

- **Landuse polygons drawn together under the surface patterns.** Without the patterns the
  polygons were already merged to a mesh a tile and variant, the colour in the vertices. With
  them (the default) each was its own mesh because its material carried its pattern uniforms.
  Only a polygon with stripes or plots (pitch, farmland, allotments, golf, orchard, vineyard)
  has a frame of its own; every other polygon of one pattern has the same uniforms except its
  lawn, which `lawnInTown` scales by how built-up the ground is. That share is now a vertex
  attribute (`surfaceLawn`, which the ground mesh already carries) and the material's lawn is
  the pattern's base; the product is the same number the per-polygon uniform was.
  `withVertexLawn` is `withGroundSurface`'s define, split out. Framed polygons keep a mesh each.
- **Lamp and tree cells 128 → 256 m** (`propCells.ts`, with its own cell functions now,
  independent of the skyline's). A lamp cell is six draws and a tree cell four or five, and
  the 128 m cells from `logs/2026-12-13-lamp-and-tree-cells.md` took the 9 draws of the old
  single batches to about 100. The reuse across rebuilds stays: a cell unchanged is kept.

## Measured

Same scenario (`?perfCapture=1`, 960x540, Balanced), `renderer.info` of a frame in the
bridge's capture, `main` against this branch:

| | main | this branch |
|---|---|---|
| draw calls a frame | 737 | 625 |
| geometries | 387 | 293 |
| shader programs | 70 | 71 |
| triangles a frame | 1.256 M | 1.304 M |

In view at Nacka from the Node scene count (`scratchpad` script, frustum-culled meshes):
380 → 259 calls: landuse 154 → 56, lamps 30 → 10, trees 19 → 9, shadow-casting calls
85 → 59. The +4% triangles is the coarser cells keeping more trees and lamps placed at the
edge (placement clips by whole cell, and a cell is bigger).

## Trade-offs

- One more program: the landuse that takes its lawn per vertex is `SURFACE_LAWN_ATTRIBUTE`'s
  variant, which three links separately from the polygon-uniform one the framed polygons keep.
- Bigger prop cells build in more at once (4x the placements a cell) and a cell changes more
  often as the anchor moves; the drive bench's worst frame stayed in its run-to-run range
  (39-47 ms against 36-44 ms).
- Not measured on a GPU. Draw calls cost CPU in the driver and three, and this is a cut of
  15% of them, but nothing here shows what it does to fps.

## Not done

- Water: three meshes a water polygon (33 in view). The tests address them by polygon name.
- Street lights' parts and the skyline's cells stay as they are: the lamp parts are one mesh
  each because the prop registry moves a knocked-over post by part.
- Static/dynamic shadow split; adaptive resolution. Neither can be measured here.

## Verification

```
pnpm check      # lint and typecheck clean; 339 files, 3969 tests passed, 3 skipped
pnpm test:lean  # see the PR
```
