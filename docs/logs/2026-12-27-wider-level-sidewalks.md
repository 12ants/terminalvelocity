# Wider, level sidewalks and stouter traffic islands

Date: 2026-12-27
Branch: `claude/project-thread-h6bx6t` (open)
Worktree: none (in place)

## Scope

1. "Sidewalks should be wider, a tiny bit taller and not slant."
2. "Traffic lights plateaus should be wider, taller and shorter": the refuge islands.

## Sidewalks

| | Before | Now |
|---|---|---|
| Street | 5.8 m | 7.2 m |
| Main road | 8 m | 10 m |
| Living street, service road | 3.2 m | 4.2 m |
| Kerb over the road | 6 cm | 8 cm |

The slant was made on purpose (2026-12-06): the back edge was let down under the lawn, and its
colour faded into the ground over two thirds of the width, so a pavement also looked narrower
than it was. Both are gone (`backSink`, `aPaveBlend`), and with them the special case for paving
beside a ramp. All of the paving now lies `KERB_HEIGHT` over the height the road has or would
have there, as decks and islands already did, with an edging down to the ground at the back.

The height is not taken from the distance to the kerb: a tile does not know the next tile's
kerbs, and the two would part along the seam.

How far the paving leans away from the kerb, by area (100 is 45 degrees), in the running game:

| | Median before | Median now | Ground's own | 90% before | 90% now |
|---|---|---|---|---|---|
| Odenplan | 2.0 | 0.7 | 0.7 | 4.3 | 2.7 |
| Ringvägen | 2.2 | 0.7 | 0.7 | 4.3 | 2.3 |
| Hornstull | 2.1 | 1.1 | 1.1 | 4.7 | 3.0 |
| Nacka | 2.3 | 1.0 | 1.0 | 5.2 | 3.8 |

What is left is the hill's own tilt, which the road beside it has too.

`TREAD_LIFT` (`stairways.ts`) follows, or the pavement would come up through steps laid in it.

## Traffic islands

1 m to 1.5 m across, 7.2 m to 5.6 m along, both halves and the gap together, and 6 cm to 16 cm
(`ISLAND_HEIGHT`) over the road. The gap people walk through is as it was. The lane left beside
one goes from 3.6 m to 3.35 m on the narrowest street that has one.

## Trade-offs and things left undone

- The paving's edge meets the grass as a step with an edging, not a fade.
- Cars and buses still drive through kerbs, and an island's is now 16 cm.
- 13 to 23% more paving triangles at the four places, under 2% of the scene, and the same number
  of meshes. One vertex attribute less. Not measured on a phone.
- A strip of grass can be left between a pavement and a shop front (Hornstull); its edge is
  sharper than it was.

## Verification

```
eslint .            # 0 errors
tsc --noEmit        # clean
vitest run          # 448 files: 4989 passed, 3 skipped, 1 failed (a missing import in
                    # crossingSignals.test.ts); that file run again after the fix: 8 passed
playwright @lean    # 12 passed
```
