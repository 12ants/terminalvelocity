# A road entering a compound junction takes the junction's grey before its mouth

Date: 2026-10-31
Branch: `claude/amazing-pasteur-0ijyiy` (open)
Worktree: none (in place)

## Scope

"Continue", after [`2026-10-30-bridge-pavement-flicker.md`](2026-10-30-bridge-pavement-flicker.md),
whose report named this as the next item: a motorway ramp's lighter highway grey where it
meets a compound junction's darker one.

At the start of the opening ride, under Värmdöleden, the slip roads are drawn in the
`highway` style (`#34373b`) and the junction they end in, in its links' `major` style
(`#2c2f32`). From 34m above, each ramp ended in a straight line across it where the
junction's paving began. Rendered pixels averaged over 12px boxes:

- about 30 on the ramp beside the mouth;
- about 21 on the junction beside it.

From a driver's eye height the step showed as a lighter apron ending at the junction's
edge. The same happens wherever a road of one asphalt style ends in a compound junction
of another. On the build's own plan:

- **at the start**, 16 ends: 6 motorway ramps and 6 minor or tertiary streets entering a
  `major` junction, and 4 secondary roads entering a `minor` one;
- **around Sergels Torg**, 6;
- **around Gamla Stan**, 3.

## A shade per vertex (`roadStyle.ts`)

`aRoadPaint` has a third component, the factor the style's colour is multiplied by
(`roadPaint` sets it to 1). The fragment shader starts from `uColor * vRoadPaint.z`.

`roadShadeToward(from, to)` is the ratio of the two styles' colours' luminance in linear
light:

- highway into major is 0.741;
- minor into major is 0.609;
- major into minor is 1.642.

One factor on all three channels lands within one 8-bit level of the other colour on every
channel: the asphalt greys differ in lightness, barely in hue. A per-vertex colour would
have cost three components, not one. The highway grey itself is unchanged: it is lighter
on purpose (newer, better kept asphalt), and the step is only wrong where the two meet.

## Where it ramps (`RoadShade`, `roadJunctions.ts`)

`joinCompoundJunctions` records, per road end in a compound junction, the **mouth**: how
far from the end the junction's paving still covers the road's centreline. It walks out in
0.5m steps, up to 60m (an acute slip road's fillet runs that far), and tests each point
against the fans of the cluster's patches and link covers.

An end gets a shade only when:

- **its road is asphalt** (`minor`, `major` or `highway`) **and not in the junction's own
  style**. A path's gravel is no asphalt to blend;
- **it is not a link**, which the junction already covers;
- **it is drawn on the ground.**

The mouths measured at the start run from 7.5m to 26.5m.

## How it ramps (`buildRoadGeometry`, `threeWorld.ts`)

The ribbon is the junction's colour from the mouth inward, the stub under the junction
included. Its own colour returns over `SHADE_BLEND`, 15m: a car length or three, so it
reads as the surface changing, not as a line across the road.

- **A vertex at each end of the ramp** on a ground ribbon (`withVerticesAt`, as a merge's
  fade has). A ribbon with an elevation profile is shaded at the vertices it has: vertices
  are added only where nothing stands on the ribbon itself.
- **The ramp is never longer than the road beyond its mouth.** A short last way of a ramp
  ramps over what it has, so its far end keeps its own colour for whatever it meets there.
  A road with both ends shaded takes the stronger of the two at each vertex.

**Zebra crossings and fills** drawn in a shaded road's style take its shade too
(`shadeAlong`), each vertex as the road is shaded at the point on it nearest that vertex.
At the start, 5 crossings and 5 fills lie on shaded roads; around Sergels Torg, 6
crossings; around Gamla Stan, 2. Left at their own colour, a crossing inside the ramp is a
plate of the street's grey on a road that has already taken the junction's.

## A step this does not reach

At the junction about 300m east of the start, one step is left. A street runs diagonally
along one edge of the junction to a node just beyond it. The planner leaves that node
alone: a street there is not at grade within 20m of it. So the three streets meeting there
are no links, and their ends never reach the paving. The junction's edge meets that
street's side, not its end.

A first version also shaded a road whose end lay under the paving without ending at one
of the junction's nodes. It found no such end at the start, Sergels Torg or Gamla Stan, so
it went.

## Trade-offs and things left undone

- **A fill's quads run up to 40m on the straight** (`MAX_QUAD_LENGTH`). A fill inside a
  ramp is shaded at its own vertices, so its shade ramps over its quads, not over the
  street's 15m. Of the fills on shaded roads at the start, one has vertices inside a ramp,
  12m apart.
- **Lines keep their own colour.** Paint is mixed in after the shade.
- **Only compound junctions.** An ordinary junction's patch is in the style of the highest
  road ending there. A side street ending in it meets the main road's asphalt at the
  mouth, as a real one does.
- **Every road vertex is 4 bytes heavier**, for the third component.

## Verification

Before and after renders against the previous commit:

- the start's ramp mouths from above, and from a driver's eye height on a ramp;
- the junction about 300m east of the start, from above and from the road below it;
- two places around Sergels Torg the build shades: secondary carriageways entering a
  `minor` junction, with the crossings on them.

The ramps at the start now darken into the junction with no edge, from above and from the
road.

Each new test was checked against a mutation of the code it covers: a road in the
junction's own style shaded, a path shaded, the mouth taken as the whole search, no
vertices at the ramp's ends, the ramp not clamped to the road, fills or crossings left
unshaded, the shader ignoring the shade, and one side of the ribbon only. Each fails a
test.

Build cost, against the previous commit (`node scripts/bench-world-build.mjs
[--location <name>] --runs 5`, the two trees alternated twice, the median of builds 2-5):

```
              before                     after
start         680ms, worst 22.6ms        626ms, worst 22.9ms
Sergels Torg  1631ms, worst 59.9ms       1662ms, worst 59.8ms
```

Both differences are within the spread of builds on this machine.

```
NACKA_E2E_CHROMIUM=/opt/pw-browsers/chromium pnpm test:all   # exit 0
  lint          # clean
  typecheck     # clean
  test          # 170 files, 2126 tests passed
  test:e2e      # 26 passed (9.6m), software WebGL
```

## Follow-ups

- Plan the node south of the junction east of the start: at grade at the node, with a
  ramp starting within the 20m checked (already in `docs/TODO.md`).
