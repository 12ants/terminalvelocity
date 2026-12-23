# Large squares are paved

Date: 2026-12-23
Branch: `claude/project-thread-hkbdoh` (open)
Worktree: none (in place)

## Scope

"Break up the large squares. They're one flat colour today, so I'd add paving patterns and some
wear", at a low cost per frame.

## Why they were flat

A square is part of the sidewalk, and the sidewalk's outer edge blends into the ground
(`aPaveBlend`, 1 on the back edge). A square has corners on its outline only, all of them 1, so
the blend held across the whole of it: no joints, and the verge's green over the paving.

## Fields of their own (`roads/squarePaving.ts`, `roads/sidewalks.ts`)

The map's squares are joined, taken in by a border, and opened by 1.6 m, which leaves out strips
under about 4.6 m and arms like them; what is under 150 m² goes too. The sidewalk's triangles
are cut along that outline as they are along the ground's bends, so a triangle is wholly in a
square or out of it. A square's corners are vertices of their own, `aPave.z` -2 or -3 for the
style and `aPave.xy` metres in the square's frame. No new attribute, material or draw call.

The frame is turned to the outline's own sides (each side's direction times four, by length):
the pavement's world-aligned grid ran askew across most squares.

The squares go to the pieces, not into the surface plan, so the deploy's bake keeps its form.

## The pattern (`roads/pavements.ts`)

Bands every 7.2 m carry it from afar; setts or slabs are seen near. All of it fades to its own
mean below a pixel. The colours come to about the pavement's own shade, so nothing glows at night.

## Squares a layer up (`providers/maplibreNormalize.ts`)

Globen's, Norra Stationsgatan's and Liljeholmen's squares have `layer=1` and no structure. They
were dropped, and there was bare green ground between the buildings. They are laid on the ground,
which is what the player stands on there, and streets are cut out of them as out of any other.

## Cost

Frame time at Medborgarplatsen, looking down so paving fills most of the view, SwiftShader at
960x540, two runs each: 392 and 406 ms before, 414 and 427 after. Paving vertices there 4,587
before, 4,884 after. Not measured on a phone's GPU.

## Trade-offs and things left undone

- The styles are not chosen by what the real square has; the tiles carry no `surface` on areas.
- Part of Globen's square is still bare: not a pedestrian area the rule above takes.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 4311 passed, 3 skipped, 1 failed: it expected squares a layer up to be left
                 # out; its expectation updated, that file re-run: 38 passed
playwright @lean # 11 passed
```

Eight squares photographed at 14:00, two of them at 23:00 as well, beside main at the same spots.

## Follow-ups

None beyond the todo.
