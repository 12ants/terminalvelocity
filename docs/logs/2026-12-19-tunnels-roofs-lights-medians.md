# Tunnels lit and painted as tunnels, rail mouths with a throat, approaches dug under streets, cutting lights, median lines

Date: 2026-12-19
Branch: `claude/jolly-tesla-vsvpjb` (open)
Worktree: none (in place)

## Scope

"Improve how roads and tunnels are generated and rendered." Asked which of the open items
that meant, the answer was all four groups, checked by measurement and screenshots:

1. The tunnel interior: road paint in a tube lit by the sun, the walls reading white where
   lights and entrance zones overlap, a rail tunnel's mouth closed by a dark wall just inside.
2. Shallow tunnel roofs: portals standing up to 1.8 m out of the ground.
3. Cutting lighting at night: no lamp beside an approach in a cutting.
4. Road surface details: turning circles, a line down a divided road's median, the
   overlapping ribbon ends of tunnels and cuttings.

## 1. The tunnel interior

**Paint in a tube.** A road in a tube has its own material (`uInTunnel`: the tube's light,
not the sky's), but its paint was in the one raised-paint mesh, lit by the sun. The planner
(`roadMarkings.ts`) now returns a third geometry, `tunnel`, for the ways the world draws a
tube for, and `threeWorld` draws it as `world:road-paint:tunnel` with the tunnel flag. The
material cache key had `elevated` take the place of `tunnel` (`deck` or `tunnel`, never
both), so a tube's paint (raised and in a tube) would have been handed the deck paint's
sunlit material: the key and the road bucket key now carry both flags.

**The light.** `tubeLight` summed the fittings' pools and clamped at 1.05. Under two ways'
rows of fittings at a junction, plus a portal's entrance zone, everything ran into the cap
and came out one flat shade, the pools gone. The fittings now combine as a union
(`1 - product(1 - pool)`), each lighting what the others leave dark, and the total rolls off
toward 1 above 0.86 instead of clipping. The wall's cream went from 0xd9d4c4 to 0xb8b1a0: in
the screenshots the wall by a portal rendered at (214, 206, 197) through ACES, white boards
either side of a dark road. At 0xc8c2b2 it was 206, so the step had to be larger than it
looks on paper.

**The rail tunnel's mouth.** A mouth-only tunnel (a rail tunnel's) was closed by an end wall
right at the portal: a dark board a pace inside the frame, and a train went into it as into
a painting. Its tube is now its throat, `RAIL_THROAT_DEPTH` (30 m) in from each portal
(half the tube each, if it is shorter than two throats), closed by an end wall there. The
throat is a tube like any other (walls, ceiling, floor, footprint, colliders), but unlit:
`throatShade` fades it to 5% at the end wall with a smoothstep, and its walls, ceiling and
floor are drawn with scene-lit materials (`throat-wall` etc.). Drawn in the tube's own
light, the first metres glowed white at midnight; lit by the scene, it is the daylight it
lets in. End walls now take vertex colours so the throat's end wall darkens with it. The
rail bed is drawn into the throat (`skip` asks for any footprint, not a cutting's).

## 2. Shallow roofs

Measured first, with a script against `__TERMINALVELOCITY_TUNNELS__.ends()`, which now
reports each end's ceiling, road and, for a portal, what its tube goes in under
(`TunnelEnd.cover`: building, street or hill, probed 3 m inside). Within 700 m of Slussen 19
of 55 portals stand over 0.3 m above the ground; **18 of them go in under a building**, the
worst five dug only 0.15 to 0.3 m (a road at grade under the long low building). Those are
behind the facade: from the air they do not show, and from the road the road runs into the
facade, which is the building-passage follow-up, not a roof. The one under the hill stands
0.43 m.

The case that does show is a street at grade crossing over an approach the tunnel's dig was
carried into, 1 to 3 m down: the planner roofs it (the street is cover from 1 m) at the
least headroom, and the ceiling and portal stand out of the street. Two plain ways on one
layer are never searched for crossings (`crossingsFromIndexJob` pairs only ways with
separation evidence), so nothing dug for it. Now:

- `plainCrossingsNearJob` finds the crossings of plain carriageways within 150 m of a
  drivable tunnel, before anything is dug, so their spans put vertices into the ways (dug
  at a segment's two vertices, an approach one segment long was dug to its far end, which
  the first version of the test showed).
- After the shortfall rounds, each such crossing of a street at grade over a way in `deep`
  digs that way to `COVERED_DIG_DEPTH` (3.1 m, `TUNNEL_MIN_HEADROOM + TUNNEL_ROOF`, held
  equal by a test) under the street, and the ramp relaxation carries it out. A junction
  holding it at grade still holds it.

At Norrmalm (-5767, 356), against `main` on a second dev server: the two street-covered
portals went from 1.85 and 2.11 m over the ground to 0.04 and 0.05 m; portals over 0.3 m
from 6 of 11 to 4, all four under buildings. Slussen is unchanged (its are buildings).

## 3. Cutting lights

`cuttingLights` (tunnelGeometry.ts) puts a fitting every 18 m along each cutting wall at
least 2 m high, the two walls staggered by half, mounted 4.2 m over the road or 0.35 m under
the wall's top, with its pool 3 m out over the road. The fittings are one instanced mesh,
`world:tunnel-cutting-lights`, on a world-lifetime material switched on with the street
lamps' `lampStrike` curve (`setCuttingLightNight`, from `refreshSceneLighting`). Their pools
go into the street layer's baked lamp light (`cuttingLightSources`, radius 11 m), through a
new `StreetContext.cuttingLights`. Round the start 109 fittings, round Slussen 495.

## 4. Road surface details

**The median line.** Opposite one-way carriageways close enough to overlap are one surface,
and each one's inner edge line is covered by the other, so a divided road read as a wide road
of lanes. The markings planner now finds, for each sample of a one-way carriageway, an
opposite one-way carriageway (directions at least 0.9 antiparallel) whose centreline is
between 1 m and both half-widths plus 1.5 m away at the same level, and paints a double line
(two 12 cm lines 24 cm apart) where the two meet: each takes its share by half-width, so
unequal carriageways split nearer the narrower one's centreline. Painted from the earlier of
the pair only, in runs of at least 8 m. Carriageways with a verge between them keep their
own edge lines and get none, as at Skvaltan.

**Not done:** turning circles. The tiles carry no `turning_circle` nodes, and a dead end
from the data alone is as often a street stopping at a park, or the cut at a tile's edge,
as a cul-de-sac: a bulb at every one would be worse than the round end. The tunnels' and
cuttings' overlapping ribbon ends need them joined into the surface, the larger job the
todo describes.

## Trade-offs and things left undone

- Building-covered portals still stand over the ground behind their facades; the road still
  runs into the facade. Cutting the opening through the facade is the building-passage
  follow-up.
- The throat's walls catch the sun where it reaches in; the ceilings cast shadow, so it
  mostly does not.
- On tiers without the baked lamp light (the default), a cutting light is a fitting that
  glows and no pool, as a street lamp is there.
- The median line has unit tests but no screenshot: none of the places looked at has
  overlapping opposite carriageways in a frame that shows them.

## Verification

```
pnpm check       # lint 0 errors (warnings only, none from this change's own lines),
                 # tsc clean, Vitest 343 files, 4060 passed, 3 skipped
pnpm test:lean   # the same, and the @lean slice: 11 passed (6.6 min), tunnels.spec's
                 # three included
pnpm perf:build  # fingerprint c77b42ff (main a7f85c1c: the start area has tunnels, now
                 # with cutting lights and tube paint); builds 1970/1261/1133 ms against
                 # main's 1909/1194/1132; worst streamed slice 17.7/9.5/10.0 ms against
                 # 16.5/12.0/11.8
pnpm road:survey -- named   # 16 places, identical totals to main: junctions 729,
                 # offGrade 11, steps 0, steep 25, short 29, bumps 78, warps 88
```

The new and changed tests: `roadMarkings.test.ts` (tube paint apart, the median double line,
none for same-way or verged carriageways), `tunnelGeometry.test.ts` (the union light keeps
its pools under the cap, throat shading, throat geometry apart and scene-lit, cutting light
placement and night switch), `tunnelPlan.test.ts` (throats and their end walls, a short
tunnel's two throats, `COVERED_DIG_DEPTH` held to the plan's constants),
`roadElevationProfile.test.ts` (an approach dug 3.1 m under a crossing street, still at grade
at its far end, none deeper where already deep; fails with the pass disabled at 1.53 m),
`threeWorld.test.ts` (the rail mouth and its throat, bed drawn into it).

Screenshots, under software WebGL with `?dev=1`, of tube interiors at the start and Slussen,
cutting walls at night at Söder (-6660, -2184), a rail tunnel's throat there before and after
the scene-lit throat, and the portals at Slussen and Norrmalm from the air and road level.

## Follow-ups

- Building passages: open the facade where a tube goes in under a building at grade.
- Turning circles need the node tags; the tiles do not carry them.
- Tunnel and cutting ribbons joined into the ground surface.
