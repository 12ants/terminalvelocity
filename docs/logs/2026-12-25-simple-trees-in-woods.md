# Simple trees in woods

Date: 2026-12-25
Branch: `claude/project-thread-5ezg8p`
Worktree: none (in place)

## Scope

"For forests and woods, only use the very low lod trees."

## What changed

- A wood's or forest's trees (`TreePlacement.stand`) are drawn near the player as the model they
  have from afar: 8 to 12 triangles, trunk included, in one instance where there were two
  (`treePartsOf`, `low-cone`, `low-round`, `low-high` in `treeMeshes.ts`). Trees in parks, along
  streets and in gardens are as they were.
- They still collide, can be knocked over, and cast and take shadows.
- Their own material (`TreeMaterials.low`): Lambert, on the near side of the edge, and drawn from
  both sides, since the model has no underside and one can stand beneath these.
- Near, every one has a trunk, and a round crown's lower ring is tucked in (`NEAR_TUCK`), or its
  corners hung in lamps that had been found clear of it.
- Far trunks are brown (`BARK_OVER_GREEN`), not dark green.

## Trade-offs and things left undone

- Past the edge a wood's round trees are still the closed `stand`, which reaches the ground: near,
  it would come down over the edge of the road. So those still change shape a little there.
- Bushes and root shade are unchanged.
- Not timed on leonel's phone.

## Verification

Djurgarden, 18.1330, 59.3275, 13:00, software rendering, 35% automatic quality, one run each:

| View | Median frame ms | Triangles |
| --- | --- | --- |
| Along the road | 86 to 84 | 232k to 205k |
| Up among the crowns | 89 to 85 | 233k to 192k |

The frame times are within the noise.

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 426 files, 4791 passed, 3 skipped
playwright @lean  # 12 passed
```

The full Playwright suite was not run.
