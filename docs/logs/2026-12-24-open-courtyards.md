# Open courtyards

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

"Continue", after the roofs and spires. That change left buildings with a courtyard under a
flat lid. Looking into why showed the courtyards themselves were never drawn: walls, lid and
plinth were built from the footprint's outer ring alone, while colliders and spawns left the
yard open. Someone standing in one saw the backs of the facades, which are culled, so nothing.

## What changed

- `buildings/courtyards.ts`: the holes that are drawn open, those of 9 m2 or more.
- `facadeRecords.ts`: a record's walls are the outline's, then each yard's, wound the other way
  so their outward side is the yard. Yard walls have windows, and no guessed doors, shopfronts
  or dressed corners.
- Flat lids leave the yards out, near (`threeWorld.ts`) and in the skyline
  (`buildingSkyline.ts`). Plinths go round a yard too.
- `blockRoofs.ts`: a block's roof has a line of walls for the outline and one for each yard,
  and slopes from all of them. A building with a yard gets one without a neighbour, up to
  9000 m2 (the wings are what has the roof). The two slopes must leave a deck between them,
  else a narrower one is tried, else the lid stays flat.
- `rooftopDetails.ts`: no skylights or fans on a flat roof round a yard. They are placed about
  the outline's middle, which is the yard, and hung over its edge.

## Cost

Gamla Stan at the default settings: 873,536 triangles in the world against 870,306 (0.4% more),
507 meshes both, build times within their own spread. Not measured on a phone.

## Trade-offs and things left undone

- The way in is still missing: the tiles carry no building passages, so most yards are only
  seen from above, or by someone who starts there.
- Yard walls are not tested against a neighbour that stands inside the yard, so a house built
  against one hides windows.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4430 passed, 3 skipped (with main merged)
playwright @lean # 11 passed
```

Before and after photographed over and inside the Royal Palace's yard, and over Gamla stan.

## Follow-ups

In `docs/todo/rendering.md`.
