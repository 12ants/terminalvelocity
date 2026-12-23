# Wheel tracks in every lane, and ramps closed where they end

Date: 2026-12-23
Branch: `claude/project-thread-pmav01` (open)
Worktree: none (in place)

## Scope

What the tunnel mouths' round left ([log](2026-12-23-tunnel-mouths-closed.md)): 13 gaps in the
walls, water at a joint and a thin line across the road at Slussen, and a stub of railing on
Sickla's bridge. Then wheel tracks on ordinary roads, left from the worn asphalt.

## The last gaps (`roads/tunnelPlan.ts`)

Each was drawn in plan with the ways, walls and openings round it. They were three kinds:

- **Dead ends.** A cutting whose way ends half a metre or more under the ground, with no planned
  way and no road in the open running on (`roadFrom`), is closed by a wall. Mostly garage ramps,
  and ways whose next piece is a tunnel left out of the plan.
- **A merge with a road over it.** Two roads within two metres in height at a way's end opened
  the lower one's wall, for its lanes. In a cutting well under the other road, the wall now
  stands up to that road's surface: below its lanes, so in nobody's way.
- **A railway by an unbuilt rail tunnel.** The rule of the last round, for a railway as well as
  a road.

13 gaps became 2, both the natural bank beside a road level with the ground (Slussen).

The water at Slussen went with the last round's floor and the wall joints. The railing stub
came up through a deck just clear of the wall's top: `PARAPET_ROAD_OVER` is 1.6 m, the
railing and a slab, where the band was 0.9 both ways.

## Wheel tracks (`roads/roadMarkings.ts`, `roads/roadStyle.ts`)

- **Strips, one to a lane**, with both tracks in the shader: the ground's surface has no across
  coordinate to lay them at. `roadLaneCentres` divides a way as its lines do.
- **They stop where paint stops**, by the same rule, and fade over 8 m: cars turn there.
- **Laid straight between bends on the ground**, 24 m apart at most, since the ground's lattice
  cuts them anyway. On a deck they keep the lines' 2 m, for its own heights.
- **Not on setts or gravel**, by the way's surface and not its class.
- The ribbons' own two tracks, one pair to a whole road however wide, are gone, and
  `UNPAINTED_WEAR` is 0.032 for 0.055 without them.

## Trade-offs and things left undone

- At night the tracks hardly show. Paint takes the lamps in full and asphalt half.
- The thin line at Slussen (-6138, -1252) is the joint of two ribbons, a tunnel's ramp and a
  deck. Cutting the ground further in under the deck did not remove it, so it is not the
  ground, and that was taken out again.
- No tracks through a junction, where they would turn with the traffic.

## Verification

```
eslint           # 0 errors
tsc --noEmit     # clean
vitest run       # 361 files: 4261 passed, 3 failed, 3 skipped. The three counted the meshes
                 # or the paint on a street; changed for the tracks and rerun, all pass
playwright @lean # 11 passed
road survey      # 47 places, every count the same as main before the tunnel mouths
perf:build       # third build 2113 ms on main, 1870 ms here; the machine varies by more
```

## Follow-ups

In `docs/todo/tunnels-and-rails.md`.
