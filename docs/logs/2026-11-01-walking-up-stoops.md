# Walking up stoops: doorstep treads as footing, not colliders

Date: 2026-11-01
Branch: `ccr-746c7895-1baun6` (open)
Worktree: none (in place)

## Scope

A third "continue" on the facade follow-ups. The one left that could be done here:
doorsteps and stoops had no collision, so a walker passed through a three-step stoop
waist-deep. The previous log left a plan for it in `docs/TODO.md`.

## Why not colliders

The plan was physics bodies: one box per riser, masked to the pill so vehicles were
unaffected, supplied to `buildingLayer` by `threeWorld`. Reading the physics showed
three problems with it:

- **The mask does not reach wheel rays.** A vehicle's wheels probe with
  `world.raycast(..., MASK_ALL)`, which takes every body whatever its mask. A car rolling
  onto the pavement would ride its wheels up a 0.5m stoop. Making wheel rays skip stoops
  means a narrower mask, but a narrower mask also drops the ground: `raycastGround` only
  runs for `MASK_ALL`.
- **Toggles go stale.** The bodies must vanish when facades or secondary details are
  off, or the walker trips on stoops that are not drawn. `buildingLayer` caches
  descriptors per snapshot, so each toggle would have to re-run `setWorld`.
- **More per-tick work.** The walker's movement resolve and its support query walk
  every body in the world each tick. That would add one more body per building with a
  door in the 140m physics radius.

A collider would also have bought nothing a walker uses. On foot, an obstacle lower than
`mantleHeight` (0.85m) is stepped onto, not walked into, and the tallest stoop is 0.5m.
The walker only needs the height under its feet.

## What it is

- **`doorstep.ts`**
  - `doorstepSurface` places a doorstep record in the world.
  - `doorstepTreadAt` gives the tread under a point: the landing from the wall out, then
    each step below it, a tread further out. This mirrors `stoopGeometry`. A single step,
    a landing or a hardstanding is one block.
  - `DOORSTEP_LIFT` (0.02m) is the lift the renderer always drew doorsteps with. It is
    now shared rather than a literal in two places.
- **`facadeRenderer.ts`** indexes the doorsteps it draws, and only those: none when
  secondary details are off, none past the facade cap. `doorstepTreadAt(x, z)` is a
  4m-cell grid query. The pill, the blob and the ball each ask once per tick, so the
  query allocates nothing.
- **`threeWorld.doorstepSurfaceAt(x, z, feetY)`** asks the committed renderer. A tread
  counts up to 0.6m above the feet, so a stoop is stepped onto from its side as from its
  front. A body far below, in a car park or on the quay under a bridge, does not jump up
  to it. This mirrors `buildingLayer.roofSurfaceAt` and its reach.
- **`nackaRuntime`'s `footingAboveGround`** takes the highest of collider top, roof and
  tread. That one function is the footing for the pill, the blob and the ball, so all
  three stand on stoops. Rising onto a tread uses the ground snap the pill already uses
  for kerbs and props.

Vehicles, wheel rays, the camera and the bus see nothing new.

## Trade-offs and things left undone

- **A stoop's side does not stop a walker.** The walker steps up onto it, which is what
  a 0.85m mantle height would have done with a collider too.
- **A stoop can reach into a narrow street** (`resolveDoorstep` checks other buildings
  and water, not the carriageway). The bus drives through it, as it did before. It
  would have run into it had stoops been colliders.
- **Canopies, awnings and balconies** are overhead and still have nothing to collide
  with. Only a jump or a wall climb meets them.
- **Not walked in the running game.** The `?dev=1` bridge has no way to find a stoop,
  and adding one only for this seemed more surface than it was worth. Coverage:
  - `doorstep.test.ts`: treads, edges, turned walls;
  - `facadeRenderer.test.ts`: drawn doorsteps only, none with secondary details off;
  - `threeWorld.test.ts`: treads in reach over a real build, none from far below, none
    with facades off.

  The runtime change is the one `Math.max` above.

## Verification

```
pnpm lint       # clean
pnpm typecheck  # clean
pnpm test       # 181 files, 2279 tests (6 new), all passing
pnpm test:e2e   # 30 passed (19.3m), bus-alight and vehicle-enter among them
```

The e2e ran in the background with `NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium`. In
this sandbox it takes longer than a foreground command's ten minutes.

## Follow-ups

In `docs/TODO.md` under "Facades, next steps".
