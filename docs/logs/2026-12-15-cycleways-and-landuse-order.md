# Cycle paths off by default; overlapping landuse drawn in an order

Date: 2026-12-15
Branch: `claude/cycleways-zfight` (open)
Worktree: none (in place)

## Scope

"Don't render cycle pathways by default and fix the ground z fighting."

## Cycle paths

A new world generation setting, `cycleways` (World options: **Cycle paths**, Off/On),
default off. `roadIsLaid` drops `highway=cycleway` ways while it is off, so they are not
drawn, collided with or joined into the road surface. A stored setting from before reads as
off. `applyWorldGeneration` still hands the snapshot back untouched when nothing would
change (the defaults and no cycleways in it).

## Ground z-fighting

Since landuse was laid flush (2026-12-15), two landuse polygons the map overlaps (a park
inside a residential blanket, a wood over a reserve) lay at one depth, and they flickered
against each other where both were drawn. Before, their hashed 2-5 cm lifts had kept them
apart. Each polygon now carries a `landuseOrder` vertex attribute, 0 to 1, from the log of
its area (smaller over larger) with a hash of its id in the last thousandth. The landuse
materials' depth bias (`withLanduseDepthOrder`, replacing `withChainedLogDepthBias`)
pulls each vertex by `DEPTH_BIAS.surface` plus up to 5e-5 more by that order. One is
always over the other, and nothing is lifted. Roads keep their larger `GROUND_SURFACE_PULL`
and still draw over landuse.

## Trade-offs and things left undone

- Only `highway=cycleway` is a cycle path here. A `path` or `footway` tagged for bicycles
  still draws.
- Seen in one still frame at the start (no flicker at the landuse edges). Z-fighting is a
  thing of motion and distance, so check it driving.

## Verification

```
pnpm test:lean   # Vitest 341 files: 4000 passed, 3 skipped; @lean slice: 11 passed (7.0m)
```
