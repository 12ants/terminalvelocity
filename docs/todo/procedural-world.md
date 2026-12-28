# Procedural world

Placement and generation follow-ups. Part of the [backlog](README.md); anything finished
moves to [`progress/`](../progress/README.md) and gets a `logs/` entry.

- ~~Furniture placement does not know about trees.~~ Done 2026-10-18 (`pavementOccupancy.ts`):
  surveyed trees are where they are, and the furniture keeps out of them (lamps stepping
  to a gap in the leaves where there is one). The scattered trees are fill and give way to
  the furniture instead, so a forest road's lamps no longer stand in the spruces. What is
  left: a scattered tree's fate depends on the furniture this build placed, which stops at
  the building distance while the trees run on for the drift allowance, so the street
  rebuild that brings a lamp into range (every 120 m of travel since 2026-11-09) takes
  away the tree it would have stood in, in the frame the lamp appears. Clearing against furniture placed out to the trees' own radius would
  end it, at the cost of placing (and not drawing) that much more.
- ~~A pill that climbs onto a house stands inside its pitched roof.~~ Fixed 2026-10-17: the
  pill and the blob stand on the roof's own volume (`roofVolumes.ts`'s `roofSurfaceHeight`,
  through the building layer). The physics collider is still the eave-height box, so a
  dislodged prop or a vehicle that somehow got up there would still see a flat roof.
- **Park fences** (`props/parkFences.ts`, 2026-12-28): none round the holes in a park, and a
  horse has not been tried against one.
