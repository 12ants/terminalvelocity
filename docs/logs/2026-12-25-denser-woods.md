# Denser woods, there with the ground

Date: 2026-12-25
Branch: `claude/project-thread-5ezg8p`
Worktree: none (in place)

## Scope

"Is it possible to improve how trees and forests are generated and rendered so they load faster
and feels denser?" Read as a wish to have it done.

## Drawing only the trees near the player (`props/nearTrees.ts`)

Near trees were drawn a 256 m cell at a time, though they show for 96 to 128 m: of the 2,000 to
3,400 instances in the cells, a few hundred were near enough to see, and the rest were folded
away in the vertex shader after costing all their vertices, in the shadow map too. The cells are
now kept hidden, for the collision frames and for trees that are knocked over, and what is
within reach is copied out of them into one batch a form. It is copied again after 20 m, or when
a cell or a tree changes.

Two thirds of that ring is beside or behind the camera. Those in view are put first in each
batch and the picture draws that many (`InstancedMesh.count`); the shadow map draws all of them
(`onBeforeShadow`), or a tree behind the camera would lose the shadow it throws into view.

## Denser (`terrain/vegetation.ts`)

- A wood had 50 trees a hectare, whose crowns covered a tenth of the ground. It has 162
  (`STAND_DENSITY_FACTOR` 1.8, where every kind had 0.55). Parks and the rest are as they were.
- A quarter of a wood's trees are young ones in the others' shade, from a seventh.
- Bushes: up to two at the foot of each tree in a wood, three small spruces in twelve triangles.
  Drawn only, with nothing to collide with, and off the roads, houses and water. They take their
  height from their tree's slope, so they ask nothing more of the ground.
- The ground of a wood is a fifth darker (`CANOPY_SHADE`).
- From afar a wood's round trees reach the ground and have no trunk (`stand`), and spruces have
  none either: 5 to 9 triangles from 8 to 12. The caps (`treeInstances`) went from 2,200 / 5,000 /
  8,000 to 4,500 / 9,000 / 15,000, since three times the trees would have run out nearer by.

The scatter grid is finer (5.6 m from 7.5), so every tree in the world has moved.

## Sooner

The far trees waited for the houses, the street layer and the lamp cells. In a world that fills
in over its own ground (the first load, a teleport) they now go in as soon as the surfaces are
planned, and are drawn right up to the player until the near ones are in. Tree colours are worked
out once a palette, not once a tree: that was most of what building a cell took.

## Trade-offs and things left undone

- Inside a dense wood a frame costs a little more, along a road beside one a little less (below).
- A wood has more collision frames, so more of `propLayer`'s 1,600 bodies are trees there.
- Lambert crowns were tried: no faster, and brighter and bluer than the colours were chosen for.
- Not timed on leonel's phone.

## Verification

Djurgarden, 18.1330, 59.3275, 13:00, PS2 look, software rendering, 35% automatic quality. Frame
time is the median over 90 frames of the second of two runs; runs differ by some 10%.

| View | Frame ms | Draws | Triangles |
| --- | --- | --- | --- |
| Along the road | 74 to 68 | 174 to 151 | 238k to 178k |
| Into the wood | 71 to 77 | 134 to 118 | 229k to 205k |
| From 26 m up | 76 to 81 | 137 to 108 | 228k to 201k |

First trees in the scene after opening the page: 17.1 to 10.4 s there, 17.7 to 11.0 s in Nacka
(18.1840, 59.3040). The curtain lifts at about the same time as before, now with the woods up.
A whole world build in Node takes as long as before (1.5 to 1.9 s), planting 2.5 times the trees
or more.

Run after merging the newest main:

```
eslint            # 0 errors
tsc --noEmit      # clean
vitest run        # 415 files, 4704 passed, 3 skipped
playwright @lean  # 11 passed
```

Photographed by day on Djurgarden and in Nacka, and on Djurgarden at 22:00. The full Playwright
suite was not run.
