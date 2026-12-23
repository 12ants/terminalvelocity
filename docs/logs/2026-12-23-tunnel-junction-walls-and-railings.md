# Tunnel walls at junctions, and railings along a step

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

What the tunnel and railing work of the same day left: a wall's end in the road at Tegelbacken,
an unrailed step at Gullmarsplan, and a ramp at Skanstull reported without an outer wall.

## A wall in the lanes

At Tegelbacken a 7 m tube joins a service road 1.4 m over it. A wall opened to another way only
within 0.5 m of height, so the stub's wall and its portal frame stood in the road. Near the end of
a way, a wall a metre or more in from the other carriageway's edge opens within 2 m now
(`LANE_INSET`, `LANE_JOIN_HEIGHT`), and a portal whose tube meets a road at over 45 degrees keeps
its frame out of that road (`RUNS_ON`). Opening walls anywhere on the other carriageway was tried
and left a hole at the corner.

## Gaps where walls meet

A wall was opened a whole station (2 m) at a time, so on the inside of a slight bend between two
tubes both walls stopped short, up to 3 m apart, with the sky under the world between. Where a
wall opens is found by halving now, so the two meet. On the outside of a bend the square ends
left a wedge: the wall, floor and roof are carried across it (`TunnelPlan.corners`).

## The railing at Gullmarsplan

A railing opened where another deck within 0.9 m touched it, which also took it away along a step
between two decks. Over 0.3 m apart (`SEAM_LEVEL`) the other deck must now reach 0.6 m every way
round the railing's foot (`OVERLAP_REACH`), as it does in a lane. A reach of 1 m put a stub back
in Gullmarsplan's lanes.

## Skanstull

The ramp at (-5815, 321) does have its outer wall. Tunnel walls are drawn on the road's side only,
and the photo had been taken from outside it.

## The flat world

It is about to become the default, so the road survey was run on it from a scratch copy: 18
places, 1 step, 65 ledges and 16 banks, against 0, 73 and 11 on real ground. The two
largest, 9.6 m on Centralbron (-6325, -1757) and 8.2 m north of Tegelbacken (-6746, -2189, 7.7 m
on real ground), are no steps: a seam between two drawn faces of the deck is open by a few
millimetres, and the survey's sample fell exactly in it, onto the track below. Sixteen portals and ten decks were looked at there: dry, closed, no wall in
a lane.

## Things left undone

- 73 ledges on real ground, most at Gullmarsplan. Every way of leveling them tried so far made
  ramps steeper, up to 28%.
- At Riddarholmen (-6331, -1772) a street that should pass over Centralbron crosses it nearly at
  its level: its ramps are too short to climb over. Both worlds, and not new.
- The hairline seams above. A wheel would have to land within millimetres of one.
- The step under Tegelbacken itself, in
  [`docs/todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md).

## Verification

```
eslint .                       # 0 errors
tsc --noEmit -p .              # clean
pnpm test                      # 354 files, 4173 passed, 3 skipped
playwright test --grep @lean   # 11 passed (6.4 min, software WebGL)
road survey, 18 places         # 73 ledges, 11 banks, as before
pnpm perf:build                # third build 1311 ms, worst slice 11.3 ms (1570 and 17.9 before)
```

The full Playwright suite was not run.

## Follow-ups

None beyond the above.
