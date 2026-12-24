# Sloping roofs in the old city, spires on its churches

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

"Do more optimizations and world refinements": the refinements half. Photographs of Nacka's
villas, Södermalm and Gamla stan picked the subject. The roofs were the weakest thing in all
three: one flat colour each, flat lids on nearly every block, and church towers drawn as
narrow blocks of flats with windows.

## Roofs over blocks (`buildings/blockRoofs.ts`)

Pitched roofs were built over a footprint's rectangle, which old blocks rarely are. The new
one follows the outline: free walls lean in by up to 3 m, a wall shared with the next house
goes straight up as a gable, and a level deck closes the middle. A narrower slope is tried
where a wing has no room, and the flat lid stays where none fits.

Only houses that stand against another get one (85% of them, 9 to 27 m high, in the northern
regions). The tiles do not say how old a block is; standing wall to wall is what tells the old
city from freestanding slabs. Shared walls are found once a fetch, from corners two footprints
have in common (`WorldBuilding.partyEdges`), so the drawn roof, the skyline's and the one
stood on agree. `partyWalls.ts` probes and finds more, but is too dear for a whole snapshot.

Of Gamla stan's 1369 mid-rise buildings 771 can have one; 70 fit no slope.

## Spires (`buildings/buildingDuplicates.ts`)

The map gives a tower one height, to its tip. A tower at least 34 m high and 4.6 times as high
as it is wide is a church's: no block of flats in the tiles looked at passes 4. Its top 42%
becomes a spire (`WorldBuilding.spire`) and its walls lose their windows. City Hall's tower
keeps its shape, with a point on the lantern alone, since a tower another rises from is skipped.

## Coverings and boards (`render/roofPattern.ts`, `roofShape.ts`)

Tile courses, standing seams and stains are drawn in the shader from the slope's own direction,
so there is no texture and no new attribute. They fade out before they are finer than a pixel
and are skipped at a low automatic quality, with the other matte shading. House roofs get white
boards along the edges, 12 triangles, near tier only. Red tile is a little browner.

## Cost

Default settings, Gamla stan: 1,012,350 triangles in the world against 1,008,034 (0.4% more);
Nacka 489,782 against 489,742. World build times were within their own spread. Frame times in
software rendering varied more between runs of one build than between the two. Not measured on
a phone.

## Trade-offs and things left undone

- Buildings with a courtyard cut out of them keep a flat lid.
- A shared wall is missed where the neighbour's corners are elsewhere: a hip instead of a gable.
- The camera's test against a block's roof walks the ray in 0.4 m steps, so it can clip a ridge.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4424 passed, 3 skipped (with main merged)
playwright @lean # 11 passed, six of them before the last merge of main (#131)
```

Before and after photographed at Gamla stan, Södermalm and Nacka at 14:00.

## Follow-ups

In `docs/todo/rendering.md`.
