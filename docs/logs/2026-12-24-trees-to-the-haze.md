# Simpler trees, more of them, out to the haze

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f`
Worktree: none (in place)

## Scope

"Make trees simpler and more performant and rendered in more often and further away. Also add
some ground shading around the roots for a more organic look (keep it low cpu cost)." Read as:
cheaper trees, more of them, drawn farther off.

## Near and far trees

Trees dissolved at `propDistance`, 128 m by default and 96 m on a slow phone, so every hill
past that was a bare green carpet. Simply moving that edge out was not an option: a tree was
120 to 220 triangles, drawn again in the shadow map.

- **Near trees** (`createTreeInstances`) keep their forms with about half the triangles: a
  spruce has four tiers with an underside from tip to tip, and the leafy crowns leave out the
  facets buried inside another clump. A crown is 48 (spruce) to 144 (palm).
- **Far trees** (`createFarTreeInstances`) are a crown and a trunk in 8 or 12 triangles, in
  three shapes, with shared corners. They take over by the same dither (`lodFade.ts`'s far
  side) where the near ones end, out to `skylineDistance`. No shadow, no collision. All cells
  share one material and three geometries, and a cell is 512 m, because the number of draws is
  what leonel's phone spends most on.
- **What the fade hides is not drawn.** Instances wholly on the wrong side of the edge are
  folded to a point in the vertex shader, and a near cell the edge does not reach is hidden,
  from the shadow map too. The first version lacked the second part and was 10 to 40% slower.

Counts: `TREE_DENSITY_FACTOR` 0.38 to 0.55; the caps (`treeInstances`) 700 / 2,000 / 3,500 to
2,200 / 5,000 / 8,000, and the frame budget now takes at most 40% off them, not 65%.

## Shade at the roots

One small ragged disc a near tree, dark at the bark and nothing at its edge, laid on the
ground's slope (four height queries a tree, once, in slices). One draw for all of them, and
nothing per frame. Its depth pull lies between landuse's and the roads' (`applyGroundShadePull`),
so it goes over grass and under a pavement.

## Trade-offs and things left undone

- A far tree is not cleared for lamps and furniture, which are placed only near the player. A
  few disappear as the player gets near.
- Seen from a free camera far from the player, the cheap trees stand close by. The edge follows
  the player, as the buildings' does.
- A cell's worth of far trees is built in one slice, about one a frame, after the near ones.

## Verification

Same view, before and after, PS2 look, automatic quality off, software rendering:

| Place | Frame ms | Draws | Triangles |
| --- | --- | --- | --- |
| Djurgarden, 18.1330, 59.3275 | 75.7 to 77.6 | 121 to 133 | 217k to 216k |
| Nacka, 18.1840, 59.3040 | 100.5 to 98.4 | 176 to 174 | 296k to 301k |

One run each, and runs differ by about 5%: read it as unchanged. Not measured on a phone.

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 398 files, 4581 passed, 3 skipped
playwright @lean  # 11 passed
```

The spruce's notches were closed after those runs (sky showed through between the tiers); the
world build and threeWorld tests ran again after it, 597 passed.

Photographed by day and at 22:00 on Djurgarden and in Nacka. The full Playwright suite was not
run.
