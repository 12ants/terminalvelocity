# Västerbron's sagging footways, holed footbridge walls, and longer spans under high decks

Date: 2026-12-22
Branch: `claude/jolly-tesla-vsvpjb` (open)
Worktree: none (in place)

## Scope

"Continue" on improving roads, bridges and tunnels by screenshot: the bridges the last
round's camera missed. This time the script read the pier caps out of the running scene
and framed each bridge from its side, from under it and along its deck, rather than from
guessed coordinates.

## Västerbron's footways hung 5 m under its road

From the deck the carriageway climbed away to one side like a hillside. Measured straight
across in a Node build, the street stood at 19.2 m and the footways at 13.9 m, and up to
7 m under it over the water. A deck sheet joins a footway to the street beside it where
they stand level somewhere, and these do at both abutments, so the sheet blended the two
into a bank 5.3 m high along each side of the bridge.

`followCarriageway` lays a path level with the carriageway beside it, unless the median
gap is over 1.5 m, when it takes the path for one on another deck. That guard is right at
Gullmarsplan. What tells Västerbron apart is its ends: a path beside the carriageway for
at least 0.8 of its lifted length, and within 1.5 m of it at both ends of that, is on the
same deck and has only sagged for want of what lifts the carriageway. It now follows
however deep the sag, upward only.

The road survey never saw this. At Västerbron it reported tilts of 5 to 8% at the bridge's
ends and nothing of the bank along the middle.

## Footbridge walls were full of holes

Along the lower edge of nearly every footbridge ran a band of speckle with the ground
showing through. It looked like two faces fighting for a depth, and was not: the parapet
stands 17.5 cm in from the deck's wall. The pixels were discarded.

A path's edge is softened over a pixel and a half by the road shader's edge fade, from
`fwidth(vRoadUV.y)`. A deck's wall takes the across coordinate of the edge it hangs from,
so it is 1 (the edge) all over: its footprint is zero but for rounding, the fade is 0 or 1
by noise, and a deck clips what is under 0.35. The fade is now the top's alone, told by
the face's normal. The last round saw this at Danvikstull and did not follow it up.

## Lamps on deck concrete

The outer wall of a deck was still cream at night. Switching the shader's lights off one
at a time in the page showed it was the lamp pools. They are graded for asphalt, and the
lamps stand on the deck, inside its outer walls. Concrete takes `DECK_POOL_RESPONSE`
(0.12) of them.

## Pier spans

Piers stood every 24 m whatever they held up, so Essingeleden, 30 m over the water with a
row to each carriageway, stood on a thicket of poles. A span is now twice the deck's
clearance there (`pierSpacingFor`), from 24 m up to 12 m high to 60 m at 30 m. Piers are
spread evenly by share of a span rather than by metres, so spans lengthen up a ramp, and
a level deck at street height has the piers it had. Columns thicken over 12 m
(`pierColumnRadius`), and a cap is never narrower than its columns.

## Trade-offs and things left undone

- **The rows under two carriageways are still out of step.** Lining a deck's piers up with
  its neighbour's would make them depend on the order the roads are built in, and so move
  when the world restreams round a player standing by one.
- **Ground pokes through the water** by the shore at Essinge in pale triangles: the 64 m
  ground grid against the water's outline, not a road matter.

## Verification

The same poses before and after: Västerbron's deck and side, a footbridge and
Essingeleden at Essinge, and under the start's motorway deck at 22:00.

```
pnpm lint             # 0 errors, 232 warnings
pnpm typecheck        # clean
pnpm test             # run as two halves at once: 343 files, 4079 passed, 3 skipped, and 1
                      # failed on time (street lamps: 45 ms against 40) with a browser
                      # running beside them; passed 3 of 3 rerun
pnpm road:survey      # named: totals identical to before. centre (22 places): bumps 67 to
                      # 65, warps 71 to 72, the rest identical; only Västerbron and
                      # Marieberg beside it moved
playwright --grep @lean  # 11 of 11 passed (6.7 min)
pnpm perf:build       # builds 1776/1282/1330 ms (main 2116/1291/1041), worst slice
                      # 31.3/12.1/12.2 ms (main 27.1/17.6/14.7): noise both ways, one run
                      # each. Fingerprint 3d3028a1 (main e01b6036): the piers and footways
```
