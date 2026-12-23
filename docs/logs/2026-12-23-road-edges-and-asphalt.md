# Road edges, worn paint and a greyer asphalt

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Leonel: "continue improving how roads and pavement render in different situations". Roads
were photographed from drivers' eye height and above in Vikdal, at Nacka Forum, Skanstull,
Fridhemsplan, Sergels torg and Hornstull, and the plainest faults fixed with general rules.

## What lies along a road's edge

Asphalt met grass, and the kerb met asphalt, in one razor-sharp line. `roads/roadEdges.ts`
follows the outline of the carriageway polygons and sorts it into runs: a gutter where a way
with a pavement or a square is at the edge, a verge elsewhere, nothing where the outline is
the seam between two tiles or runs over another road. The runs become strips in the paint's
material (`roadMarkings.ts`), told apart by the paint weight (-1 verge, -2 gutter). The shader breaks their outlines with noise: gravel out over the grass,
dirt in along the kerb.

- Every run has the outside on its right hand. Laid the other way a strip faces down and is
  culled, which is how the first version drew nothing.
- In the paint's own mesh they cost too much: 265 000 vertices on top of 222 000 at Sergels
  torg. Points that do not bend the edge are left out (180 000), and the strips have tiles of
  their own, drawn within 160 m (`EDGE_REACH`) and faded out by 155.
- A verge takes the night's street light as asphalt does. Taking all of it, it was the
  brightest thing on the ground.

## Asphalt and paint

Asphalt went from `#474a4b` to `#5a5c5c`, and the share of the night's light it takes from
0.5 to 0.34, so a lit street looks as it did. Lines and zebra stripes are worn through in
flecks (`paintLeft`).

## Give-way triangles on a centre line

The row of triangles goes at the first place back from the junction that no other road
covers. On a divided road that could be the gap between its two sides. The lane now has to
stay clear for `GIVE_WAY_ROOM` (5 m) more, room for a car to wait.

## Light specks across the asphalt

At Sergels torg a row of light pixels crossed the road. The triangulation makes a triangle
of three outline points that lie nearly in a line, and `roadSurfaceMesh.ts` left out every
one lower than 5 mm, since over a bank it stands on edge as a flap. Where that line goes
from kerb to kerb, leaving it out is a slit in the asphalt. It is now drawn where its three
corners are level to 2 mm.

The first try, drawing each tile 1.5 cm out over the next, changed nothing: the tiles meet
exactly. Counting the edges with a triangle on one side only, in the running game, is what
found it.

## Cost

Building the world at Sergels torg takes as long as before (`perf:build`, two runs each side
by side: 8.5 s after, 8.8 s before). The edges in view there are 6 meshes and 5 700 triangles.
They hold 171 000 vertices for the whole snapshot.

## Trade-offs and things left undone

- A deck has no gutter: its outline is not among the ground's carriageways.
- Three nearly straight points at different heights still leave the slit, since drawn they
  would stand up as a flap.
- The kinks, steps and straight pieces seen in the same photographs are in
  `docs/todo/rendering.md`.

## Verification

```
eslint src tests  # 0 errors, 318 warnings
tsc --noEmit      # clean
vitest run        # 368 files: 4289 passed, 3 skipped, 1 failed on the list of road layers;
                  # its expectation updated, that file re-run: passed
playwright @lean  # 11 passed
```
