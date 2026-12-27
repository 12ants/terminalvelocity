# Roads end in a clean line

**Asked:** "disable the road blend effects on roads with no sidewalks"

Read as: asphalt and gravel roads both, since neither has a sidewalk there.

## What changed

`ROADS_BLEND_INTO_GROUND` in `roadStyle.ts` is off. Set it to true to have all of it back.

- Asphalt: the strip along an edge with no pavement (`verge`) is not built. It carried the grass
  coming in, the loose gravel, and the faint cracks along such an edge, which go with it.
- Gravel: the surface no longer thins out toward its edge, and is not cut along its core for it.

Left as they were: the dirt and shade at a kerb where there is a pavement, a low ramp's earth
sides, and a gravel road's ruts with grass between them, which lie down its middle.

## Checked

Photos before and after of a gravel road (18.1770, 59.31706) and an asphalt one
(18.19055, 59.30023) in Nacka.
`tsc` clean, ESLint 0 errors, Vitest 5014 passed and 3 skipped with newest main merged, Playwright `@lean`
12 passed before that merge. The full Playwright suite was not run. Not measured on a phone; there is
only less to draw.
