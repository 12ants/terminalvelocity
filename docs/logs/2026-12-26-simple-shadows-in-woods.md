# Simple shadows in woods

**Asked:** "use a very simplified shadows in forests"

Read as: woods only. Trees in parks and along streets keep their real shadows.

## What changed

- A wood's trees no longer throw a shadow into the sun's shadow map. The patch at a tree's
  roots is its whole shadow: one soft shape of six triangles, drawn out away from the sun or
  moon by the vertex shader (`setWoodShadeLight`), longer under a low light and round under a
  closed sky. All of them are one draw.
- That patch is a little wider and darker than under a park's tree, since it is alone in
  seating the trunk on the ground.
- Trees coming and going round the player ask for the shadow map again only when one of them
  throws a shadow (`nearTrees.shadowsMoved`).

A tree in a wood therefore shades neither the player, a car nor the road beside it.

## Checked

Photos at the edge of a wood (18.1330, 59.3275) and in Nacka (18.17655, 59.30945), old and
new. Walking along the first, the heaviest frame went from 119 to 114 thousand triangles; the
usual frame is the same, since the shadow map is not drawn in it.
`tsc` clean, ESLint 0 errors, Vitest 4,902 passed and 3 skipped, Playwright `@lean` 12 passed. The
full Playwright suite was not run. Not measured on a phone.
