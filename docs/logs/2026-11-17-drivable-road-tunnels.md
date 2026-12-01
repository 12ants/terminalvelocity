# Road tunnels you can drive through

Date: 2026-11-17 (into 11-18)
Branch: `ccr-ae5208e5-937kw2` (open, PR #27)
Worktree: none (in place)

## Scope

Asked for: "include generation of tunnels and railroads". Settled with the user as two
projects, tunnels first: **drive through tunnels, see rails, trains later**. This is the
tunnel half. Choices the user made:

1. Road tunnels only. Foot and cycle underpasses stay hidden.
2. Cut holes in the ground at build time (not a shader discard, not lowering the terrain).
3. Archways through buildings and garage ramps stay out; the bus keeps its tunnel penalty;
   the tunnel check is in `test:lean`.

Design: `docs/superpowers/specs/2026-11-17-drivable-road-tunnels-design.md`. Plan:
`docs/superpowers/plans/2026-11-17-drivable-road-tunnels.md`.

## Which tunnels (`roads/tunnelScope.ts`)

OpenMapTiles folds three things into `brunnel=tunnel`. On the shipped tiles 86 of 125
`service` and 50 of 69 `minor` tunnel pieces lie mostly under a building, at a median of
18 to 24 m: archways into courtyards and ramps into garages. Dug six metres down, every
courtyard arch would be a trench in front of a wall. A tunnel at most 60 m long with half
its length under buildings is a passage; motorway and trunk never are (housing is built
over the E4). Path tunnels stay hidden too. `isSurfaceVisible` draws a tunnel only when the
caller passes the drivable set; the bus router never does, so `HIDDEN_ROAD_COST` and the
opening ride are unchanged.

## How deep (`roads/roadElevationProfile.ts`)

A tunnel used to be dug only where it crossed a street, to the crossing clearance under it,
so one under a park stayed at grade on the flat world. A drivable tunnel is now capped
`TUNNEL_DEPTH` (6 m) under the ground over it along its whole length, and the cap ramps out
at the 6% road grade into its approaches. Over real ground the approaches may now be dug,
but only from a drivable tunnel's dig (the `deep` set); before, a street dug there was
buried out of sight, and now it is a cutting.

The dig spreads across junctions into **carriageways only**. Counting on the shipped map
found it spreading through every footpath, path underpass and courtyard arch that met a
ramp: 219 portals and 10.2 km of cutting round Sergels Torg. After: 41 portals, 3.1 km.

## The plan (`roads/tunnelPlan.ts`)

A pure planner over the profiled tunnel ways. Each stretch is classified by how deep its
road lies under the ground over it, so a tagged tunnel with too little cover at its mouth
starts as a cutting, and a cutting with a building or a street at grade over it is roofed
there (nothing is left standing over a hole). It gives runs, square-ended footprints (a
round cap opened the hill over the tube's first metres), walls that open where another
tunnel joins at one level and run on unbroken at a tile seam, ceilings, floors, portals,
end walls and lights. A way is an id, a width and a profile, so rail tunnel mouths can use
it.

## Opening the ground (`terrain/groundCuts.ts`)

The cuttings are cut out of the elevation ground mesh, the flat plane, the flat world's
water sheet at -0.45 m (which would flood every cutting), landuse, water and pavements.
A triangle no cut reaches is copied exactly; one it does is clipped and re-triangulated with
its attributes interpolated, untouched corners snapped back so it meets its neighbours. A
geometry no cut reaches comes back as the same object. A flat plane with a hole is no longer
slid with the anchor, or its hole would slide off the cutting. The road profiles are built
ahead of the ground now, since the cuts come from them.

## Drawing (`roads/tunnelGeometry.ts`)

Inside a tube everything is unlit, in the tube's own constant light, and the road gets a
material variant lit the same way (`uInTunnel`). Lit by the scene, the sun reached a road a
hundred metres under a hill wherever the shadow map stopped, and the sky's ambient made the
walls brighter at noon than at midnight. Portals, cutting walls and cutting floors are in
the open air and lit normally. The 1 m shoulder between kerb and wall has a floor: without
one the sky showed through a strip down both sides of every cutting (found in screenshots).
Lamps, posts and trees keep 0.6 m clear of a cutting (they landed on its rim, half over the
wall), and none line a tunnel road, which would have put a row of lamps along the hill
over every tube.

## Physics and the camera (`roads/tunnelGround.ts`, `nackaRuntime.tsx`)

The ground was `max(terrain, road)` everywhere, which pushed a car that reached a tunnel up
onto the hill. `composeGroundHeight` is the one rule now: in a cutting the terrain is gone;
in a tube, a body asking from under the terrain stands on the road and one asking from over
it (or with no height to go by, as a spawn does) on the hill. Walls, ceilings and portals are
`BridgeCollider`s on the bridge layer, which the chase camera's boom casts against. A body in
a tube under a lake is dry (`isUnderTubeRoof`).

## Trade-offs and things left undone

- **The inside of a tube was not seen in a browser.** The free camera could not be steered
  into one. The tests stand in for it, listed in
  [`todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md).
- **Nothing was looked at with Hills on Real**, and the approach depth at real portals was
  not measured: `perf:build` cannot decode the elevation tiles in Node.
- Known gaps (shallow covered stretches, overlapping ceilings at underground junctions,
  lights not turned with the road, tubes under water measured from the surface, sunlit paint
  in tubes, no lamps in cuttings) are in the same todo file.

## Verification

```
pnpm check       # lint, typecheck clean; 229 files, 2670 tests passed, 3 skipped
pnpm test:lean   # check, then 5 Playwright specs passed (2.5 min), tunnels.spec.ts among them
```

The drive-through is `tests/physics/tunnelDriving.test.ts`: a car drives down a cutting,
through a tube under a wood (more than 4 m under the wood's top halfway) and out the far
side; another stays on the wood over the tube.

`pnpm perf:build` (Nacka, flat world), before and after:

| | before | after |
| --- | --- | --- |
| warm builds | 1673, 1678 ms | 1529, 1550 ms |
| slices | 2874 | 2944 |
| worst slice, cold | 42.4 ms | 30.5 ms |
| worst slice, warm | 35.3, 22.4 ms | 17.6, 25.8 ms |
| fingerprint | 175d160f | 60765b51 |

Run-to-run noise on this machine is about 200 ms, so no change in build time is claimed. A
mid-way run had the cold worst slice at 57 to 66 ms: the footprints were outlined every 2 m
and joined, offset and indexed in one slice. Every 8 m, with a yield between each step,
fixed it.

Counted on the shipped map (drivable ways with a tube or cutting):

| Snapshot | road tunnels | passages | tube | cutting | portals | end walls |
| --- | --- | --- | --- | --- | --- | --- |
| Ryssbergen | 119 | 6 | 1566 m | 2350 m | 24 | 5 |
| Sickla | 190 | 3 | 2121 m | 2180 m | 31 | 2 |
| Gamla Stan | 373 | 29 | 7192 m | 4071 m | 46 | 25 |
| Sergels Torg | 373 | 46 | 3401 m | 3050 m | 41 | 25 |

No motorway or trunk way came out as a passage.

## Follow-ups

In [`todo/tunnels-and-rails.md`](../todo/tunnels-and-rails.md): rails next, looking inside a
tube and at Hills on Real, building passages, foot and cycle underpasses, the bus through
tunnels.
