# Artworks at the art points, and trees by species

Date: 2026-12-23
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

Asked for: procedurally generated artworks at the map's art points, with levels of complexity
in the settings menu, and better trees.

## What the map has

513 distinct `artwork` points in the shipped tiles, a position and often a name, never a
shape. The busiest 400 m circle holds 25 of them, the median one 8. Each was drawn as the same
grey 1.8 m cylinder.

## A different work at each

`props/artworks.ts` plans, `props/artworkForms.ts` models. A plan is a form out of twelve, a
size, a plinth and materials, all rolled from the point's name and place (not its id, which
names the tile it came from and would change the work with whichever tile loaded first). A
name that says what the work is of decides the form: "Månhästar" is an animal, "Byst" a
figure, "Gyllene porten" an arch.

- The plan comes first in the street build, so benches and lamps keep clear of the real size.
  It is shrunk to the room it has from walls and kerbs. Points inside a building or on a
  carriageway get nothing.
- Complexity (Artworks in the graphics settings: Off, Simple, Detailed, Intricate) changes
  only the modelling. The rolls are named, not drawn in turn, so what a level adds never
  shifts the rest, and the colliders are the same at every level. Performance is Simple,
  Balanced Detailed, High Intricate.
- They are solid, as a monument is, not knocked over as the cylinders were. An arch can be
  walked through.
- One draw call per 96 m square: colour, roughness and metalness are vertex attributes, so
  one material does granite and steel. Modelling yields between parts, and works still in
  reach are kept when the street layer is built again.

`stableNumber` was not enough for the rolls: texts that differ only in their last letter come
out within a few 256ths of each other. `rollFrom` stirs the bits.

## Trees

- Four forms rather than two: spruce with drooping boughs, pine with pads on a bare red trunk,
  round broadleaf, slim birch with a pale trunk. Broadleaf crowns are clumps with leaf sprays
  standing off them. The first version, one lumpy ball, looked like a cut gem.
- The scatter picks form and height partly from smooth noise about 45 m across, so a wood has
  stands of one kind and age, and one tree in seven is undergrowth at about half height.
- `TREE_CROWN_SHAPES` is by form now, and still the one table the renderer, the pavement
  occupancy and the camera's sightlines read. Spruce and broadleaf keep the old outlines, so a
  lamp that stood clear of a street tree still does. Positions and density did not change.

## Trade-offs and things left undone

- Tree crowns cost more: 100 to 203 triangles against 42 to 80, trunks 36 against 20, and up
  to five draws a cell against three.
- An intricate work is 3 000 to 10 000 triangles; modelling one the first time can take a
  slice of up to about 5 ms in software-rendered Chrome.
- Art inside buildings and stations, and murals, are not drawn. Monuments keep their obelisk.

## Verification

Whole frames at 1280x720 with a live shadow map under SwiftShader (software rendering, where
every vertex costs more than on a GPU), median of seven, over an empty scene of 51 ms:

| Scene | Added a frame | Triangles in view |
| --- | --- | --- |
| 2 000 trees, before | 67 ms | 81 000 |
| 2 000 trees, after | 112 ms | 199 000 |
| 25 artworks, cylinders | 1 ms | 1 600 |
| 25 artworks, Simple | 13 ms | 15 700 |
| 25 artworks, Detailed | 38 ms | 107 500 |
| 25 artworks, Intricate | 110 ms | 370 400 |

Crowns were first 144 to 245 triangles; trimmed after this measurement. The baked shadow map,
the default, draws the shadow pass only when something changes. Not measured on a GPU.

```
eslint .                       # 0 errors, 290 warnings, none in the new files
tsc --noEmit -p .              # clean
vitest run                     # 356 files, 4191 passed, 1 timed out, 3 skipped
playwright test --grep @lean   # 11 passed (15.0 min, software WebGL)
```

The one that timed out is `roadElevationProfile.test.ts`' "yields more often on more roads", at
its 5 s limit in the full run. It passes run alone, on `main` and here, and tests nothing this
changed. The sandbox was slow that hour: the lean slice took 7.4 minutes the day's earlier runs.

Looked at on Skeppsholmen (ten works in view) at every level, on Djurgården and in Nacka, at
noon with the PS2 look off. The full Playwright suite was not run.

## After the merge

This and the [roads-first loading](2026-12-23-roads-first-loading.md) merged minutes apart
without a conflict, and together they drew most trees as bare trunks. The arrival of trees one
by one matched each crown mesh to its trees by `kind`, and the meshes are named by form now.
It matches by `treeFormOf`. The forest road test in `threeWorld.test.ts` caught it on `main`.

## Follow-ups

In [`docs/todo/rendering.md`](../todo/rendering.md).
