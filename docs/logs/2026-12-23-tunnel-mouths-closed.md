# Tunnel mouths closed where they meet ramps and bridges

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

"Continue with tunnels and bridge connections." Photographed at Sickla, Skanstull, Slussen
and Norrtull on real hills, and counted with a scratch check that casts rays from each
planned road out to its walls in eight areas (Sickla, start, Skanstull, Danvikstull, Slussen,
Gullmarsplan, Norrtull, Tegelbacken): 48 places with three or more rays through on main, 13 here.

## Walls (`roads/tunnelPlan.ts`)

- **Across a portal.** At a bend two ways' walls were joined tube to tube and cutting to
  cutting only. The portal's frame was meant to close the mixed case, but it stops short of
  any road beside it. What is left after the like joints is now joined too, on the cutting's
  line, since that part stands in the open.
- **A railway under the hill.** A rail tunnel is built only 30 m in, but a road's wall was
  opened along all of it, onto nothing. It is ignored where none of it is planned.
- **A roof a storey down.** A cutting's wall came up to the ceiling of any tube beside it,
  even one at its feet, and was then five centimetres high. One under half of
  `TUNNEL_MIN_HEADROOM` over the floor no longer counts.

## The ground's opening

- **Tight bends.** The opening was outlined every 8 m and the walls every 2, so on a 10 m
  radius it was cut a metre inside the wall and the sea showed. `FOOTPRINT_STRAY` keeps a
  station where a chord would stray 2 cm. Straight ramps still have one every 8 m, which is
  what keeps the union's slice short.
- **Joints.** Two square-ended openings left a wedge of ground over the road at a bend. The
  joint wall now takes its own wedge out.
- **Kerbs.** A road level with the ground at its middle can have a kerb under it where the
  ground falls across: that is a cutting now, from 4 cm.

## Floors and railings

- The shoulder's floor goes on 2 m under the road, sinking 0.4 m: at a taper the ribbon is
  narrower than its mapped width, and there was water in the wedge. Not level under it, for
  the reason the floor was stopped at the edge: it stood over the road on real ground.
- Shoulders are the road's asphalt. They were `#2e2f31`, which was the road's own colour
  until it was made a worn grey.
- A ramp's parapet is open where a road runs at its height (`PARAPET_ROAD_BAND`), and a deck's
  railing counts the drop to a cutting's floor (`dropAt`): its lift alone is measured from
  the ground the cutting was dug out of.

## Trade-offs and things left undone

- 13 gaps left, most at a junction of three ways (Norrtull, Tegelbacken) or a rail cutting's end.
- At Slussen a triangle of water shows at the foot of one joint (-5849, -1218), and a thin
  line crosses the road where a tunnel ramp becomes a bridge (-6138, -1252).
- At Sickla's bridge (-3518, 620) the ramp's railing no longer crosses the road, but a short
  stub of it still stands at one edge.
- `dropAt` is covered by a unit test. None of the places photographed looked different for it.
- The floor of a shoulder still shows inside a junction where two tubes overlap: paler now.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 361 files: 4250 passed, 3 skipped
road survey      # 47 places, every count the same as main
playwright @lean # 11 passed (8.0 min)
perf:build       # third build 2034 ms on main, 1856 ms here; the machine varies by more
```

## Follow-ups

In `docs/todo/tunnels-and-rails.md`.
