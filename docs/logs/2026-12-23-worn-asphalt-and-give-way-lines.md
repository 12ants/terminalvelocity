# Worn asphalt, give-way lines and centre lines that warn

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

Make the road network render more realistically. Photographed from the driver's seat round the
start, Norrtull and Skanstull on real hills, what looked least real was asphalt nearly black
from kerb to kerb, and junctions with hardly any paint.

## Asphalt (`roads/roadStyle.ts`)

`#303336` became `#474a4b`, with patches a few metres across, 6% paler or darker. The street
lamps and the night fill were graded against the dark one, and at night the grey was as pale
as the pavement beside it, so asphalt takes half of that light (`NIGHT_ASPHALT`).

## Markings (`roads/roadMarkings.ts`)

- **Who gives way.** Ways rank by class (`roadRank`). A street or greater that ends on a
  greater road, a tertiary or up, that runs through there has triangles across the lane that
  arrives. Not a one-way out, a merge under 30 degrees, a service road, a gap through a
  divided road, or an approach with a stop line at lights.
- **Teeth.** A strip whose line narrows keeps its own width: narrowed with the line, the
  shader's across coordinate bent in each triangle and the teeth leaned.
- **Side streets.** A lesser street that ends on a greater road no longer breaks the lines
  inside its kerbs. One that carries on across it still does.
- **Warning dashes.** 9 m with 3 m gaps, against 3 with 9, over the last 30 m before a place
  the centre line stops at.
- **Tertiary streets** have a centre line, and no lane lines.

## Trade-offs and things left undone

- Two streets of one class meeting have no give-way line, a roundabout's arms included where
  the ring is mapped as their own class.
- Wheel tracks are still only on decks and ramps: the ground's surface has no across
  coordinate to lay them at.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 360 files: 4236 passed, 3 failed, 3 skipped. Two of the three fixed and
                 # rerun in their files (253 of 254 pass); the third, "clears a forest back
                 # from the lamps", fails on main too, where trees have no crowns
playwright @lean # 11 passed (7.7 min)
perf:build       # third build 1517 ms on main, 1537 ms here
```

## Follow-ups

None.
