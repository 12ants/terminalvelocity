# Tunnel portals framed, tube ceilings tilted with the road, tube light toned down

Date: 2026-12-07
Branch: `claude/tunnel-portal-seams-17966083798679` (open), after PR 14 merged
Worktree: none (in place)

## Scope

"Now fix the structure seams too": the seams the previous change
([log](2026-12-06-kerb-stones-sunken-pavements-highway-grading.md)) left. Those were noted
as tunnel, cutting and footbridge ribbons overlapping where they end on each other, and two
ramps side by side each drawing their own railing.

## What the seams turned out to be

Before changing anything I surveyed the joints. A Node world build counted railings that
run parallel to another one close beside them. In the browser I took close-ups of
ground/bridge/tunnel joints at Slussen and Södermalm, and front and side views of the
three portals nearest (-6160, -1235).

- **The parallel railings are correct.** All 985 pairs within a couple of metres are the
  two sides of a footbridge or path bridge about 2 m wide. Once a pair had to have no road
  surface between its two rails, the count went to 0. No change was made.
- **No ribbon overlap showed** where a path bridge, a cutting or a tube meets the next
  structure in the close-ups.
- **What did show**, all at tunnels:
  1. A bright sliver down the side of a portal opening, and a band over it. The cutting's
     walls, the tube's walls and the portal ended on lines of their own. Wherever these
     were a few centimetres apart, the sky showed through. Where a wider cutting met a
     narrower tube (a 12 m approach into an 8 m tube), the gap was a metre wide.
  2. A slit along both top edges of a tube on a cross-fall. Each wall top follows its own
     kerb (`floor(side) + TUNNEL_HEADROOM`), but the ceiling was flat at the centreline
     height. That left a wedge open on the high side and a step on the low side.
  3. Tube walls close to white. The lighting added in the previous change, together with
     the ambient, pushed the cream wall colour past 1 near every fitting and through the
     whole entrance zone.

## Portal frame (`tunnelPlan.ts`, `tunnelGeometry.ts`)

A portal is no longer a headwall quad over the opening. It is now a frame:

- A headwall from a lintel 0.3 m under the ceiling up to the ground.
- A jamb on each side, from 0.2 m under the road up to the lintel.

Both run past the wall thickness, and past the walls of a wider cutting that meets the
portal. The tube's walls and ceiling and the cutting's walls therefore end behind a face
instead of meeting each other on an edge. Where the walls do line up, the frame is hidden
behind them.

The plan carries the values the frame needs:

- `edgeCeilings` and `edgeTops` give each side's ceiling height and the ground height over
  that side's wall and frame corner.
- `frameHalfWidths` gives how far the frame reaches on each side.

The lintel runs straight between the two wall-top corners and level beyond them.

**The first version stood in traffic.** It widened both sides to the cutting's width. At a
slip road splitting off at the mouth, a jamb then stood in the slip road's carriageway: two
slabs from the road up to the overpass. That side's wall was already opened there for the
junction. Now each side is walked outward in 0.25 m steps (`FRAME_PROBE`), and the walk
stops at the first point on another way's carriageway or shoulder. Only ways within a
tube's headroom in height count, and the way the tube runs on into is not counted.

## Ceiling follows the cross-fall

`TunnelCeiling.edgeHeights` gives the ceiling's height at the -1 and +1 walls: each kerb's
height plus headroom, the same as the wall top under it. The ceiling's two half-quads go
from the centreline to those heights, so the ceiling now meets each wall top exactly. The
centreline `heights` are unchanged, and so are the colliders in `tunnelGround.ts` that read
them.

## Tube light

| | before | after |
|---|---:|---:|
| `TUBE_AMBIENT` | 0.6 | 0.72 |
| `LIGHT_GAIN` | 0.6 | 0.3 |
| `ENTRANCE_GAIN` | 0.45 | 0.2 |
| ceiling (`MAX_TUBE_SHADE`) | none | 1.05 |

The bands at the fittings and the brighter entrance still read. The tube no longer reaches
white anywhere, and it is a little lighter between the fittings.

## Trade-offs and things left undone

- **Underground junctions** still draw overlapping ceilings, and a railing stands inside
  one tube junction (seen at the same portals). This is the "underground junctions" gap
  already in `todo/tunnels-and-rails.md`.
- **Walls in an underground junction still read white**: s3 and s6 are the same there,
  so they are not lit by the tube's light. They are most likely a cutting's walls, lit by
  the sun, under another way's tube ceiling. Part of the underground-junctions gap.
- **A thin cream line at the side of one portal's opening** (the first portal's front view)
  is not the sky. It is a lit surface, most likely the tube's own wall just inside,
  seen edge-on and lit brighter than the shaded cutting wall beside it. With the toned-down
  light it went from about 230 to 216 RGB.
- **A frame stops up to 0.25 m short of a slip road**, and the stop is a single step. A
  slip road that bends away right at the mouth can leave part of that side unframed. That
  wall is opened there for the junction anyway.
- **The frame's top is straight between three heights**: the two sides and the centre.
  Ground rising over the opening by more than that line can leave the terrain's cut edge,
  rather than the frame, as the visible top.

## Verification

```
pnpm check      # lint and tsc clean; Vitest 313 files, 3671 passed, 3 skipped
pnpm test:lean  # check as above, then the @lean Playwright slice: 10 passed (9.2m)
```

Unit tests added:

- `tests/world/roads/tunnelPlan.test.ts`:
  - a portal's frame reaches a wider cutting's wall, and its top reaches the ground on a
    sloping hill
  - the ceiling's edges follow a 1 m cross-fall
  - a slip road at the mouth stops that side's frame at the wall
- `tests/world/roads/tunnelGeometry.test.ts`:
  - the frame spans the wall thickness, from under the floor, with nothing under the
    lintel inside the opening
  - the ceiling's two edges sit 1 m apart on a 1 m cross-fall
  - the tube is never lit past 1.05

Before and after views of the same three portals were taken in the browser (`?dev=1`,
18.0683 59.3206). Compared with before (s3):

- The first frame version (s4) put two slabs in a slip road's lanes. The clipped one (s6)
  has none.
- The overlapping grey ceiling slabs over the junction behind the first portal now read as
  one surface.

## Follow-ups

- Underground junctions: one ceiling over a junction, no railings inside one.
