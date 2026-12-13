# Lamps and trees come in a cell at a time, and stay while unchanged

Date: 2026-12-13
Branch: `claude/affectionate-curie-soidft` (open)
Worktree: none (in place)

## Scope

"Optimize performance and load in street lights and trees more incrementally, like
buildings are." Chosen scope (asked): 128 m cell batches, built nearest first after
placement, kept across street rebuilds while unchanged; placement stays in the street layer.
Measured with a Node bench and unit tests, not a browser capture.

## What changed

- **Placement unchanged, drawing moved out.** `buildStreetInto` still places lamps and trees
  (the occupancy order matters: furniture gives way to lamps, trees to everything), then
  groups them by skyline cell (`groupIntoCells`) with a hash of what each cell draws.
- **`createPropCellLayer`** holds the live cells outside the root (`world:prop-cells`, like
  the skyline, so neither a street swap nor a full rebuild takes them down). On a street
  layer's commit it keeps every cell whose signature matches, drops emptied ones at once,
  and queues the rest nearest the anchor first. A changed cell's old batch stays up until
  its replacement goes in, so nothing blinks.
- **`pump` builds queued cells** in a 2 ms share, at least one a pump, as the skyline does.
  A blocking rebuild (`replace` without `incremental`, the tests) flushes them.
- **Clipped by cell, not circle.** Clipped to the circle, every cell on its edge changed with
  each anchor move and was built again: 0-6 tree cells kept per rebuild. A cell is now in if
  any part is in reach: 9-15 kept. Superset of the old circle, so nothing visible is lost; the
  "cell centre in reach" rule was cheaper but on Performance leaves the edge ~10 m inside the
  fade's visible ring. Lamps are still clipped to the building draw distance.
- **Physics props** are the street layer's plus every live cell's; a kept cell's frames are
  collected again round the new anchor (cheap: no geometry). Knocked-over lamps: `lampIds`
  says what is a lamp; `find` switches off a built one; a cell built later checks
  `brokenLightIds` itself.
- **`cellRevision()`**: bumped when a street layer's queued cells are all in. The runtime
  redraws the baked shadow map on it too; `revision()` keeps its meaning (a build swapped in).
- **Shader warm-up** compiles the first lamp and first tree cell off screen, before it goes in.

## Measurement

Scratch bench (not committed): Nacka tiles, Balanced, anchor stepped 40 m at a time over
~1 km, each street rebuild pumped in 4 ms pumps until it and its cells are in. Three runs
each, 8 rebuilds a run:

| | `main` | this branch |
|---|---|---|
| total per rebuild, median | 68-93 ms | 64-96 ms |
| worst single pump | 19-27 ms | 14-18 ms |
| lamp/tree meshes in scene (end spot) | 9 | 93-99 |

`perf:drive` at 60 and 120 m/s: unchanged within its noise.

## Trade-offs and things left undone

- **Draw calls up ~10x for lamps and trees.** The point of cells is that frustum and shadow
  culling drop all but the near ones, but that is unmeasured on a GPU. If it does not pay,
  256 m cells are the next try.
- Total CPU per rebuild is unchanged within noise: clipping by cell draws more trees at the
  edge, which eats what reuse saves. The win is smaller frame spikes and no rebuild of
  unchanged cells' geometry.
- Lamp cells still rebuild more than tree cells: new roads coming into reach add lamps to an
  edge cell, which changes it.

## Verification

```
pnpm check      # 339 files, 3968 passed, 3 skipped
pnpm test:lean  # see the PR
```

New: `tests/world/props/propCells.test.ts` (6), and a street-layer test that kept cells keep
their meshes and that props point at what is on screen.
