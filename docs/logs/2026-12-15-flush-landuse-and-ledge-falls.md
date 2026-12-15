# Landuse flush with the ground; walking off a roof or deck is a fall

Date: 2026-12-15
Branch: `claude/affectionate-curie-soidft` (open)
Worktree: none (in place)

## Scope

1. "Don't elevate landuse" / "disable the small rise above the ground": with the relief
   (Height differences) off, every landuse polygon still stood 2-5 cm over the ground.
2. "When the player falls from a building or bridge, make sure the falling animation is
   triggered."

## Landuse flush

`FLAT_BAND` in `terrain/terrain.ts`, the height every kind falls back to with the relief
off, was 2-5 cm per polygon (hashed on its id). It existed to keep overlapping polygons and
the ground mesh off each other's depth pixels. It is now 0. Measured before the change on a
sloped 8 m and 64 m grid, every kind stood 0-2.3 cm over the ground; it now stands at 0.

Lying flush on the ground mesh needs something else to win the depth test. Under the
logarithmic depth buffer `polygonOffset` is inert (`render/depthBias.ts`), so both landuse
material paths get `DEPTH_BIAS.surface` through `withChainedLogDepthBias` (since replaced by `withLanduseDepthOrder`), which runs
after the lamp-pool and surface-pattern `onBeforeCompile` hooks those materials already have
(the existing `applyLogDepthBias` assigns over them). Roads keep their larger
`GROUND_SURFACE_PULL`, so they still draw over landuse.

## Falls off an edge

A grounded walker only ever eased toward the ground under it (`groundedFeetY`), so stepping
off a roof or bridge deck kept `grounded` true. The body glided down at the walk, with the
walk clip playing, and landed with no roll. Now `walksOffLedge` (`player/groundFollow.ts`)
ends the grounded state once the ground is more than `WALK_OFF_DROP` (1 m) below the feet.
The fall branch runs the same tick, so the animator plays `falling` and, past
`BOXMAN_HARD_LANDING`, the roll. 1 m is above every intended step down (stoop stairs up to
0.6 m, the bus's 0.68 m floor) and below a storey. Not applied inside the bus.

## Trade-offs and things left undone

- Two landuse polygons that overlap on the map now share a depth and can flicker where both
  are drawn. They were kept apart by their different hashed lifts. The ground mesh is
  handled; polygon-on-polygon is not.
- The ball form (`ballMotion.ts`) and the blob have their own vertical step and were not
  changed.
- Not checked in the real renderer.

## Verification

See the pull request.

## Follow-ups

- If overlapping landuse flickers, give each landuse bucket a stable, distinct depth bias,
  or drop the duplicates when the snapshot is built.
