# Forest roads that blend with the ground

Date: 2026-12-25
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

"make forest roads blend with the ground better". Most of the roads through woods that the
default settings lay are streets and service roads tagged unpaved, drawn as gravel; the rest
are asphalt with no pavement. Both were cut out of the ground with one clean line, and the
gravel was one flat pinkish beige.

## Gravel that thins out

The road's own shader thins the gravel toward its edge, so what shows there is the ground
itself: the same colour on any land use, in any region, at any hour, with nothing to match.

It has to know how far in from the edge a pixel is, and the surface is triangulated from kerb
to kerb. `gravelEdges.ts` cuts it along each way's core as well (the partition that already
cuts it along the ground's contours) and gives every vertex 0 in the core and 1 at the edge.
Worked out from the ways and not from the surface's outline, which is also cut at every tile's
seam: thinned toward those, each road would have had a gap a tile. The edge is 1.15 m at most
and 44% of the half-width, so a footpath keeps a middle.

At the very outline the gravel is always nothing: where the noise ran thick, the last of it
showed as a line.

## Ruts, and grass between them

One strip down each unpaved road on the ground, in the mesh of the road's edges
(`RUT_WEIGHT`), so the only new draws are where a wood had no such mesh in view. An unpaved
road is no longer given painted lines either.

## Grass over asphalt's edge

In the strip that already carried the gravel verge, along every road edge with no pavement. A
first try as pale as the ground drew a bright line along the road, worst under a lamp: it is a
shade darker now (`grassColor`).

## Trade-offs and things left undone

- Gravel paths in parks and in town, with walking paths turned on, change the same way.
- `track` ways, only laid with every road turned on, thin at their edges but get no ruts.
- Where gravel meets asphalt the asphalt still ends in a clean line over it.
- Not seen or timed on a phone.

## Verification

Software WebGL, old and new in turn: 76.7 and 75.2 ms before, 76.4 and 73.7 after, on a gravel
road in Nacka (122 draws to 123, 238 to 241 thousand triangles); 68.7 before and 68.0 after on
Djurgarden.

```
eslint          # 0 errors, 380 warnings
tsc --noEmit    # clean
vitest run      # 427 files, 4796 passed, 3 skipped (with main merged)
@lean           # 12 passed
```

## Follow-ups

- Gravel dragged out over the asphalt at a junction, ruts on tracks: `docs/todo/rendering.md`.
