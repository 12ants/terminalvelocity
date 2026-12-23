# Tunnels and rails

What the drivable road tunnels (2026-11-17) leave open, and the rail project that comes
next. Part of the [backlog](README.md); anything finished moves to
[`progress/`](../progress/README.md) and gets a `logs/` entry. Design:
`superpowers/specs/2026-11-17-drivable-road-tunnels-design.md`.

## Rails: done 2026-11-18, and what is left

- ~~Rail lines drawn as a network of their own.~~ Done: `WorldData.railways`, ballast,
  sleepers and rails, trams in the street, rails set into the road at a level crossing,
  decks on piers, and a rail tunnel's mouth (`logs/2026-11-18-rails.md`).
- ~~Trains~~: done 2026-11-20 as trains you watch, on the lines round the player
  (`logs/2026-11-20-trains.md`). What they leave open:
  - ~~Riding a train, and stops~~: done the same day. Trains stop at mapped stations, and a
    standing train is boarded and left with E. What that leaves open:
    - **A track that ends at a switch**, a double track merging into one: its trains run off
      the end of their run there and vanish, and a ride on one ends there. Sharing a single
      track both ways needs a timetable that plans where trains pass.
    - ~~**Platforms**~~: done 2026-11-27 for the map's platforms on the ground: raised by
      the track along them, solid, and a rider steps off onto one.
      Still on the ground beside the track: below a viaduct at a station on one, and over a
      station in a tunnel, whose platforms are on another layer or in it and not built.
    - **Inside a car**: the rider is hidden and the camera on the train outside.
    - **Only the ridden train is carried across a rebuild**: the others on its run follow it,
      and trains on other runs can still move when their run's anchor changes.
  - ~~Collisions~~: done 2026-11-21. Cars near the player are bodies (trainBodies.ts):
    solid to cars, props and the walker. Still no barriers at a level crossing; and a walker
    on the track is shoved along in front of a train rather than knocked down.
  - **A train appears at a run's end within sight**: at a terminus, or the end of the
    built track after the player has moved on.
  - **Level crossings**: a train keeps its height over the bed across one, about 0.4 m
    over the rails set into the road.
  - **Several parallel tracks**: a middle one, with a track each side, takes its direction
    by its id rather than by the rule of the road.
- ~~Checked in a browser by what is drawn, not by eye.~~ Looked at 2026-11-19: beside the
  mainline the track reads as track, sleepers, rails and bed
  (`logs/2026-11-19-tunnels-and-rails-by-eye.md`).
- **A little cost left in the densest snapshot.** Round Sergels Torg (729 rail ways) rails
  still leave a few slices of 54 to 66 ms where the build without them stays under 45 ms.
  The crossing search, whole subway tunnels and the piers were traced and fixed
  (`logs/2026-11-18-rails.md`); what is left was not traced.
- ~~**A rail tunnel's inside**~~: since 2026-12-19 a 30 m throat in from each portal,
  darkening to an end wall, lit by the scene, the track drawn into it
  ([log](../logs/2026-12-19-tunnels-roofs-lights-medians.md)). A train still goes through
  the end wall out of sight, and is lit by the scene in the throat.
- **Stations, overhead wires, signals, level-crossing barriers**: none. Platforms on the
  ground are built (2026-11-27), and since 2026-11-28 those mapped as lines beside a track
  too; none has stairs or a ramp up its end, so a walker climbs onto one.
- **Past the steel-rail reach a bedded line is a flat strip of stones**: since 2026-12-02,
  connected bridge chains and railway corridors are closed across tile splits
  (`structureReach.ts`), trams render full-length rails in the surface pass, bedded steel
  rails extend past sleepers (`railReach`), and `trainNetwork.ts` builds unbroken runs
  across the loaded snapshot rather than clipping tracks at `buildingDistance`. Far
  viaduct decks are still drawn.
- **Furniture under a rail bridge**: the track's keep-out runs under a deck too, so no lamp
  stands right under one.

## Tunnels: looked at 2026-11-19

- ~~The inside of a tube has not been seen in a browser.~~ Seen with the walker stood in a
  real tube (`standIn` on the dev bridge). It turned up a walker lifted onto the hill over a
  tube on every restream, a black road, a dirt band that did not show and lights across the
  road, all fixed (`logs/2026-11-19-tunnels-and-rails-by-eye.md`).
- ~~Nothing has been looked at with Hills on Real.~~ Measured at the 26 portals round the
  start. Out of a hillside mouth the approach was dug 3.5 m under level ground for 60 m,
  because a ramp was limited to 6% over the ground rather than in the world. An approach may
  now climb at 6% in either frame, whichever is out sooner. The floor of a cutting stood over
  the road on real ground and is now laid on the shoulders only.

## Tunnels: known gaps

- **A covered stretch shallower than a tube.** Where a building or a street at grade
  stands over a cutting less than `TUNNEL_HEADROOM + TUNNEL_ROOF` deep, the plan roofs it
  anyway, and the roof stands above the ground there. Since 2026-11-28 a street meeting the
  dug road at a node or running alongside it, or over a dig under a metre, is no cover
  (`logs/2026-11-28-footways-on-bridge-decks.md`
  section 6): at Slussen 103 roof points over the ground became 17, at Sergels torg 111
  became 63. Left: streets whose surface reaches over an approach 1-5 m down without
  crossing its centreline. Digging approaches deeper under crossing streets was tried and
  made the rail approaches worse.
- **Underground junctions** (fixed 2026-12-07,
  [log](../logs/2026-12-07-underground-junctions.md)): a cutting's wall under another
  way's tube is drawn as that tube's wall, the later of two overlapping ceilings gives way
  8 cm under the other, and a bridge-tagged way's railing stops where its road dips into a
  tunnel. Left: at Slussen (-6160, -1235) the bridge-tagged ways meet the junction 1.8 to
  2.5 m above the tube's floor, so a slab edge stands in it and their walls cross the
  curved tube's carriageway; that is the road profiles disagreeing. The tube's walls reading
  near white under overlapping lights was eased 2026-12-19: the fittings combine as a
  union, the light rolls off under white, and the cream is darker.
- ~~**On real ground a body stands 5 to 16 cm over the drawn road in a dug approach**~~
  Fixed 2026-12-07 ([log](../logs/2026-12-07-decks-colliders-railings.md)): physics stands
  on the faces a profiled road is drawn with (`setDrawnRoadSurfaces`), not its profile.
- ~~**A cutting inside a park lay under the lawn**~~: fixed 2026-12-19. The cutting was a
  hole in the park, which a park's mound does not draw; a cut park is split across its
  holes ([log](../logs/2026-12-19-deck-concrete-parks-over-cuttings.md)). Seen at Slussen,
  where a rail cutting's parapets stood on the grass.
- **A tube under water is measured from the water's surface**, not the lake bed: 2 tunnel
  pieces on the shipped map touch water.
- **Structure seams** (fixed 2026-12-07, [log](../logs/2026-12-07-tunnel-portal-seams.md)):
  a portal is a frame the tube's and the cutting's walls end behind, a tube's ceiling
  tilts with the road's cross-fall, and the tube's light stops short of white. The
  "parallel railings" on ramps were the two sides of footbridges, and are correct. The
  underground junctions it left are fixed (above).
- ~~**A tube under a hill laid on the hilltop**~~ Fixed 2026-12-07
  ([log](../logs/2026-12-07-roads-level-tunnels-load.md)): a tube under ground higher than
  the line between its portals was draped onto the hill, its walls along a street.
- **Slussen** (seen 2026-12-07): one 16 m cell rises about 2 to 12 m; six portals within
  50 m at different floor heights. The headwalls that stood over the ground there were
  tubes roofed under a street or building at the full 5 m headroom over a shallow dig: the
  ceiling now comes down under the ground to `TUNNEL_MIN_HEADROOM` (2026-12-09,
  [log](../logs/2026-12-09-shallow-tube-roofs-plain-crossings.md)). Measured again
  2026-12-19 with what each portal goes in under (`TunnelEnd.cover`): of Slussen's 19 portals
  over 0.3 m, 18 go in under a building, behind its facade, and the street-covered ones are
  now dug to `COVERED_DIG_DEPTH` (Norrmalm's from 2.11 m over the ground to 0.05,
  [log](../logs/2026-12-19-tunnels-roofs-lights-medians.md)). Left: a road at grade under a
  building runs into the facade (the building passages follow-up below).
- ~~**Road paint in a tube is lit by the sun**~~: lit by the tube since 2026-12-19.
- **A step under Tegelbacken** (-7116, -2579): two service roads in tubes join 1.4 m apart in
  height, their profiles disagreeing over 7 m of road. The walls round it are closed and out of
  the lanes since 2026-12-23
  ([log](../logs/2026-12-23-tunnel-junction-walls-and-railings.md)); a strip of sky still
  shows under the higher road's edge, seen from the lower one.
- **Tunnel mouths at joints** (2026-12-23, [log](../logs/2026-12-23-tunnel-mouths-closed.md)):
  walls, ground and floors are closed across a portal. Left: 13 gaps in eight areas, most
  where three ways meet (Norrtull, Tegelbacken) or a rail cutting ends (Sickla -3153, 300);
  a triangle of water at Slussen (-5849, -1218); a thin line across the road where a ramp
  becomes a bridge (-6138, -1252); and a ramp at the start that ends in the open (-549, -204).
- **End walls**: 25 to 34 per central snapshot, mostly ramps into car parks not mapped
  under a building, and tunnels whose far end is outside the build's range.
- ~~**Lamps in a cutting**~~: since 2026-12-19 the cutting walls carry lights
  (`cuttingLights`), switched with the street lamps and baked into the lamp light. On a tier
  without the baked light they glow and throw no pool, as the street lamps do there.

## Tunnels: follow-ups

- **Building passages**: archways through a building into its courtyard, and ramps into a
  garage under one. OpenMapTiles tags them `brunnel=tunnel`; they stay hidden
  (`tunnelScope.ts`, `PASSAGE_MAX_LENGTH`). Opening one means cutting the arch through the
  facade and its collider.
- **Foot and cycle underpasses**: about 600 ways on the shipped tiles, hidden by choice.
  The same machinery would build them; stairs down into one need handling.
- **The bus through tunnels**: `HIDDEN_ROAD_COST` still applies to every tunnel, so no bus
  route changed. Letting the bus use them would move the opening ride.
