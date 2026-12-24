# Land use that fades into its neighbours, in Roy Andersson's palette

Date: 2026-12-24
Branch: `claude/project-thread-ps4q5f` (open)
Worktree: none (in place)

## Scope

1. "continue to fine tune the rendering of roads, bridges, ground, nature etc. try to make the
   landuse differenses subtle and blend naturally". This is the ground and nature part; roads
   and bridges were done apart.
2. "use roy andersson as inspiration", read as the colours of the same ground, grass and trees.

## Borders that fade

Each landuse polygon is a mesh of one colour, so its edge was a ruled line. Softening the
geometry would want a strip along every border. Instead `terrain/groundBlend.ts` rasterises the
polygons, in the order they are drawn over each other, into one 512 x 512 map over 2,440 m
round the build's anchor, smooths it 3 x 3, and both the ground and the landuse read their
colour and their share of lawn from it. Either side of a border reads the same map, so no line
is left.

- The place read is pushed by the two broad noise readings the surface shader already took, so
  the border wanders for one more texture fetch and no more noise.
- Pitches, tracks, playgrounds, pools, stadiums, flowerbeds and ice have an edge someone laid
  out (`hasOwnEdge`): they stay out of the map and keep their own colour.
- Grass blades read the same map on the CPU with the same push, or they would show the old line.
- The ground is on screen before the map is drawn: until then it shows its own colours.
- The map is drawn in slices, and only with Ground patterns on.

## Closer, quieter colours

Every polygon that blends goes 38% toward the bare ground round it (planted ones went 18%,
built ones not at all). `mutedPalette.ts` then takes a quarter of the ground's saturation and a
third of the foliage's, and leans both toward a pale putty. It is applied where the palettes
are read, so the tables still say which kind is greener and every region is muted alike.

A first, stronger muting (36% and 24% on the ground) turned Nacka's woods to sand.

## Trade-offs and things left undone

- Sky, light and buildings keep their colours. Andersson's flat overcast would change all of
  them, and is a choice of its own.
- Two test limits moved with the palette: the dense city's saturation from under 0.05 to under
  0.07, and the desert's red over green from 0.05 to 0.03. The north's ground is now tested as
  its old colours, muted.

## Verification

Frame time in software WebGL at Djurgarden, old and new alternating: 96.2 and 79.2 ms before,
89.0 and 82.0 after, so no difference outside the spread between runs. An earlier single
pair, before the last change of colours, read 78.8 before and 86.1 after there, and 104.6 and
107.3 at Nacka. Draw calls and triangles are the same (133 and 216 thousand; 174 and 301
thousand). Nothing was measured on a phone.

```
eslint          # 0 errors, 361 warnings
tsc --noEmit    # clean
vitest run      # 406 files, 4630 passed, 3 skipped (with main merged)
@lean           # 11 passed
```

## Follow-ups

- The roadside verge against the ground, an overcast grade, and the phone's cost: in
  `docs/todo/rendering.md`.
