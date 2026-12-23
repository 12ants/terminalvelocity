# Landuse that does not flicker, ground and roads sooner, fewer full buildings

Date: 2026-12-23
Branch: `claude/project-thread-xwhsd5` (open)
Worktree: none (in place)

## Scope

1. The ground flickers where different landuses meet.
2. Ground and roads should load in faster; cut loading nobody needs.
3. A lower buildings budget.

## The flicker: a pull in pixels, not only in metres

Landuse lies flush with the ground mesh and with other landuse, and what keeps one over
another is a depth pull of millimetres (`depthBias.ts`). The geometry was right: heights
under a flickering spot agree to a hundredth of a millimetre. The rasteriser is what
disagreed. It snaps a triangle's corners to a fraction of a pixel, so two triangles of one
plane differ in depth by a fraction of what the plane moves across a pixel. Along the ground
from eye height that is 13 cm at 10 m and 13 m at 100 m (360 lines), and the pull was lost in
it: whole triangles of landuse went into the ground mesh as the camera moved a millimetre,
worst at the low resolutions a phone draws at.

- `SLOPE_PULL_PIXELS`: every pull adds a share of `fwidth(vFragDepth)`, up to 1 px over the
  landuse order and 1.15 px for roads and paving. A level is a ninth of a pixel; the worst
  snap WebGL allows is a sixteenth.
- The pulls moved to the fragment shader. A capped pull is not linear, and blended across a
  64 m ground triangle it was 1 mm where it should have been 6.
- Pitch lines, railway beds, rails and sleepers, signal pools and lamp shadows lie a few
  centimetres up, which the landuse's pixel would cover from some 40 m off. They take the
  roads' pull now.

Tried first and dropped: standing each mesh on an origin of its own, against float rounding
far from Nacka. It changed nothing.

Measured with only ground and landuse drawn (640x360, six headings, four frames a few
millimetres apart), share of pixels that change:

| | before | after |
| --- | --- | --- |
| Skeppsholmen, 1.7 m up | 8.27% | 0.04% |
| Skeppsholmen, 40 m up | 3.44% | 0.06% |
| Nacka, 1.7 m up | 0.007% | 0.003% |
| Nacka, 40 m up | 0.355% | 0.021% |

## Ground and roads sooner

- **The shader warm-up stands aside.** It builds a small city at start-up to compile
  materials, and went on taking turns with the real build after the map had arrived. It now
  waits from then until the roads are in (`awaitingRoads`).
- **Roads are shown before their paint, the tunnels and the track**, which follow with the
  landuse, in a group of their own (`world:road-markings`).
- **Advert posters are fetched when a board is first drawn**, not when one is built. The
  warm-up's boards, never drawn, brought down 600 KB beside the first map tiles.

Chromium at a quarter of its speed, drawing stubbed out, from page start, two runs each:

| | before | after |
| --- | --- | --- |
| ground in | 10.4, 10.1 s | 9.3, 7.9 s |
| roads in | 19.3, 19.3 s | 15.9, 12.9 s |
| all built | 26.3, 26.2 s | 32.6, 25.6 s |

## Buildings budget

`facadeInstances` 900 / 3,500 / 6,000 to 600 / 2,200 / 4,000, and `FACADE_DISTANCE_SHARE`
0.2 / 0.32 / 0.5 to 0.15 / 0.24 / 0.4: full facades reach 96 m at the default, from 128 m.
At the Nacka start that is 10 buildings in full instead of 53. Past it they are the skyline,
as before. Lamps, trees and props keep their old distance (`propDistance`): a block that
becomes its skyline is still there, a bench is not.

## Trade-offs and things left undone

- Whatever stands on the ground can lose about a pixel at its foot.
- The runs after the change vary a lot (roads 12.9 to 15.9 s), and one finished the whole
  world later than before. What was moved behind the roads still has to be done.
- Not measured on a phone or any real GPU.
- Streamed worlds while driving are not built faster; only loads and teleports show roads
  earlier.

## Verification

```
eslint           # 0 errors, 310 warnings
tsc --noEmit     # clean
vitest run       # 361 files, 4219 passed, 3 skipped
playwright @lean # 11 passed
```

Pictures of Nacka and Skeppsholmen compared before and after: landuse that was in shards is
whole, the rest is the same.
