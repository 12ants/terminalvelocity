# Grass and the other ground surfaces have patches, stripes, plots and flowers

Date: 2026-11-28
Branch: `ccr-bb8d4f9f-ld720h` (open)
Worktree: none (in place)

## Scope

"Make patches of grass and other surfaces more visually interesting, keeping with the
performant theme and style of the game." Asked what bothered them about the surfaces as they
were; the answer was to carry on, so these were my calls:

1. Colour variation in the shader the ground and landuse already share, rather than a texture
   per kind or geometry (tufts, stones): no new draw calls, no build time, and it shows under
   the PS2 look, where the grass normal map (the only detail there was) is switched off.
2. Every landuse kind its own pattern, with the OSM tag under the map's class used to tell a
   park, a meadow, scrub and a flowerbed apart.
3. Off at the performance tier.

## How it looked before

Every landuse polygon was one flat colour edge to edge (its kind's colour, a small per-polygon
shade drift, greyed with building density), and the bare ground between them one colour per
80 m density cell. The grass normal map was the only detail, and the PS2 look, the default,
turns it off. A suburb's yards, its lawns and the forest floor read as sheets of painted card.

## 1. The cover under the class (`WorldArea.cover`, `maplibreProvider.ts`)

OpenMapTiles puts most of the ground under a few classes: in the shipped tiles 2,675 `grass`
polygons are plain grass, but 866 are parks, 221 scrub, 137 meadow, 105 garden, 58 flowerbeds,
56 allotments, 87 grassland and 10 golf courses, all `class=grass`; `wood` splits into forest
and wood, `rock` is bare rock, `sand` a beach. The provider read only the class, so the colours
`threeWorld.ts` had for park, meadow, scrub, garden, allotments and golf were never used.
`WorldArea.cover` now carries the `subclass` where it differs from the class. Only how the
ground looks follows it: the relief bands, the trees and the terrain index stay the class's,
so nothing under a wheel or a tree moves (`pnpm perf:build`'s fingerprints are unchanged).

## 2. Colours (`threeWorld.ts`' `LANDUSE_COLORS`, `groundTone.ts`)

Looked up by cover first. Added the classes that were falling back to the neutral green:
`rock` (216 polygons of bare granite, drawn as lawn), `kindergarten` (180), `suburb` and
`neighbourhood` (district outlines laid as lawn over whole suburbs; now the residential
colour, and greyed with the city like it), `college`, `education`, `flowerbed`, `shrubbery`,
`grassland`, `bog`, `swamp`. `park` was a dark green no polygon had ever been drawn in; it is a
mown lawn's now, a little greener than plain grass. `forest` is a shade darker than `wood`.

## 3. The pattern (`terrain/surfacePattern.ts`)

`withSurfacePattern` chains onto the material after `withLampPools`, as the paving's pattern
does, and tints `diffuseColor` after `color_fragment`. In world space, so the broad patches run
on across a polygon's edge onto the verge beside it. Per kind or cover (`surfacePatternFor`):

- **Broad patches**, tens of metres across: lighter and darker, drier toward straw at one end
  and damper and darker at the other. Every amount is in standard deviations of the noise, so
  `patches: 0.2` is ±20% at the lightest and darkest twentieth of the ground.
- **Clumps**, about 3 m: tussocks, bushes, stones; faded out as a clump nears a few pixels.
- **Stripes** along the polygon's own lines (`surfaceFrameFor`, off its smallest enclosing
  rectangle): a pitch mown in 5.5 m stripes across its length, golf fairways, farmland's,
  orchards' and vineyards' rows along it. A sine divided by its own slope on screen: hard-edged
  close to, gone before it can alias.
- **Plots** for allotments, about 9 by 4.5 m, a shade each, three in ten bare soil.
- **Flowers**, 12 cm, in yellow, white, violet and red: a flowerbed is a quarter flowers, a
  meadow a few in a hundred half-metre cells, a lawn an odd daisy.
- **Lawn** for built ground (yards, school grounds) and the bare ground: the low patches go
  toward grass. Most of Nacka's yards have no polygon over them and are the bare ground,
  which is also what most of a suburban view is. Less of it in the city
  (`lawnInTown`, 30% less where the density is full city): not none, since the density counts
  Nacka's large slab blocks as city as surely as the stone city, and their yards are lawn.
  The ground mesh carries its share per vertex (`SURFACE_LAWN_ATTRIBUTE`), as it carries its
  tone; a polygon takes it at its centre.

One program for every landuse material and one for the ground: the pattern is uniforms, left
on `material.userData` (`SURFACE_UNIFORMS_KEY`) as the lamp pools leave theirs.

## 4. Cost

Measured with a throwaway page that draws three full-screen layers of ground (the ground,
a residential blanket and a lawn over it, as in a suburb) at 448 lines under SwiftShader:

| Version | ms a frame | Plain material |
| --- | --- | --- |
| Hashed value noise, two octaves, every pixel | 93-100 | 46-48 |
| The same from a 128² noise tile, trilinear | 89-92 | 48-52 |
| Tile with one mip level a fetch, clumps fetched only near | 77-84 | 46-51 |

Most of the cost was the always-on part: the noise, and then the filtering (two mip levels a
fetch cost a third again under SwiftShader). It stays a 128² tile (`getSurfaceNoise`) laid
twice for the broad patches, the second 1.37 times larger and turned 0.62 rad, so the two never
repeat within sight; the clumps' fetch is at the finest mip inside their branch, and every fade
comes from one footprint, `fwidth` of the world position. The plots and flowers still hash per
cell, inside their branches.

In the game, at the default settings, a freecam over the woods, pitch and open ground 220 m
from the start, under SwiftShader: two alternating runs each of main and this branch gave
1168/1171 against 1153/1219 ms at eye level (noise) and 1409/1400 against 1498/1461 ms looking
down on the ground from 45 m (about 5%). The headless frames are slow for reasons of their
own; the comparison is what counts. On a GPU it is two small fetches and a few dozen
instructions a pixel. The performance tier lays no pattern (`surfacePatterns` in
`resolveEffectiveRenderQuality`), so a player who picks it gets the old cost; not scaled by the
frame budget, since a budget change rebuilds only the buildings.

## Trade-offs and things left undone

- **Seen at a grazing angle a flower is a smear**, a short bar a few pixels long. Smaller
  (it was 20 cm) helped; a flower as a cluster of dots would read better close to.
- **Stripes and plots are laid off a smallest enclosing rectangle**: right for a pitch or a
  field, arbitrary for an L-shaped golf course. Allotment plots are a grid, not the mapped
  plots.
- **`suburb` and `neighbourhood` are still drawn.** They say where a district is, not what
  covers the ground, as the protected areas the provider drops do; drawn in the residential
  colour they do no harm, but dropping them is the real fix and changes the terrain index.
- **The flat plane's lawn slides with it**, as its tone always has: both are worked out at the
  anchor it was built at.
- **Trees and the relief still go by class.** Scrub could get bushes, a meadow taller tufts;
  left for the vegetation scatter.

## Verification

```
pnpm check        # lint, typecheck clean; 261 files, 3119 tests passed, 3 skipped
pnpm perf:build   # fingerprints 7867d801 / eca497f1, the same as main; build 3307 ms (main 3298)
pnpm test:lean    # check as above, then the @lean slice: 9 passed (8.8 min)
```

Before and after screenshots, by the freecam (`__NACKA_TUNNELS__.lookFrom`) from a resume at
two spots near the start: Nacka's slab-block yards (18.18134, 59.31155) and the woods, pitch
and open ground at 18.17674, 59.31134. Shader compilation was checked in the browser by the
same runs (no console errors), and the inspector confirmed the yards are `residential`.

## Follow-ups

- Drop `suburb`/`neighbourhood`/`quarter` polygons as the provider drops protected areas.
- Vegetation by cover: bushes on scrub, tufts in meadows.
