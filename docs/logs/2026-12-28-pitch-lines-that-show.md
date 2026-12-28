# Pitch lines show, and stay whole from afar

Date: 2026-12-28
Branch: `claude/project-thread-6aig2c`
Worktree: none (in place)

## Scope

"Make football pitch lines appear over the ground." The same builder draws tennis and basketball
courts and running tracks, so theirs show as well.

## Why there were none

The lines were planned, built, laid on the ground and drawn, but every triangle was wound to face
down, and the paint is single-sided: all 364 in the unit test's pitches were culled. The older tests
only asked whether the mesh was there. `pushSegment` winds them up now, and the test checks each one.

## Whole from afar

A line is 16 cm wide, under a pixel from a few dozen metres off, and showed as a row of dots.
`createPitchLineMaterial` (`sportsPitches.ts`) widens it along the ground in the vertex shader and
draws the line's own width of that, or a pixel where it is thinner, softened and fainter with
distance. The fading is the root of the line's share of the pixel, not the share: true to life, the
far half of a pitch seen from eye height had next to none.

The widening is reckoned for a picture 240 lines high instead of the real size, which would need a
uniform kept up to date. On a sharper picture the ribbon has some clear pixels beside the paint.

The lines blend now, so they are drawn with the roads: render order 39 is under every road's, so a
road over a pitch covers them. The warm-up world has a pitch, or their shader would compile in play.

## Trade-offs and things left undone

- Still one draw call and the same number of vertices, with one more attribute (12 bytes a vertex).
  Speed not measured on a phone.
- The nets of far goals still break into dots.
- Trees and houses the map puts on a pitch stand on its lines.
- Lamps do not light the lines at night, as before.

## Verification

Photographed at Gullmarsplan's pitch (18.08499, 59.30641) before and after, by day and at 23:00, and
at Zinkensdamm (18.05016, 59.31568), from the air, from 5 to 6 m and from eye height.

```
pnpm lint        # clean
pnpm typecheck   # clean
pnpm test        # 479 files, 5284 tests passed, 3 skipped
playwright @lean # 13 specs passed, in two shards
```
