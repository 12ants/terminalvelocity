# Real elevation

The Mapterhorn ground and what still assumes a flat world. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- ~~**Facades on a slope draw their uphill windows and doors into the hill**~~, and
  doorsteps on the downhill side need more than a three-riser stoop: done 2026-11-18.
  Walls on plots steeper than 4 m stand on a foundation since 2026-11-19, and mapped
  `steps` are flights since 2026-11-20.
- **Flights are only as steep as the ground model**: on 2026-12-02 `Ground detail` moved to
  nested multi-resolution grids (8/16 m z13 on Coarse, 4/8 m z14 on Fine, 2/8 m z15 on Ultra,
  with conformal outer seams and parent-tile fallback; see
  `logs/2026-12-02-world-and-rendering-pass.md`).
  Where LiDAR z14/z15 tiles exist, Fine and Ultra resolve steeper banks; Coarse stays on
  shipped z13 tiles offline.

From `logs/2026-12-23-flat-default-and-osm-heights.md`:

- **Only peaks carry a height in the tiles.** OpenMapTiles drops `ele` from every other node
  (viewpoints, stations, survey points), so OSM peaks raises 32 hills over the shipped
  Stockholm tiles. More would need another source, such as an Overpass extract at build time.
- **A tag is a height over the sea, and the flat world is at 0.** Far inland every tagged top
  is a lone mountain; a base level per place would fit there.

From `logs/2026-11-07-real-elevation-and-title-screen.md`:

- ~~**Turn it on by default again**~~ Done 2026-11-28 (and again 2026-12-23, after part of
  a day with the flat world the default). A Flat stored while Flat was the default is moved onto Real once. It still
  draws at about two thirds of the flat world's frame rate under software WebGL, below.
- **Measure it on a GPU.** A hilly build writes about three times the vertices of a flat one
  (landuse 0.66M, roads 0.42M, ground 0.18M at Nacka) and takes 1.6s of build against 0.8s.
  The ground layers are now tiles, frustum-culled and hidden past the fog's opaque depth
  (`render/splitGeometryJob.ts`, `render/fogCull.ts`). Software WebGL still draws about 0.5M
  more triangles a frame than the flat world (roads 259K against 115K, landuse 214K against
  24K, ground 123K against 18K at Nacka) and runs at about two thirds of its frame rate. A
  real GPU has not been measured.
- ~~**A coarser grid in the distance.**~~ Done 2026-12-02 via conformal two-tier
  `WorldElevation.inner` grids (`groundMesh.ts`, `latticeDrape.ts`, `terrainGeometry.ts`):
  the ground mesh and every draped surface step smoothly from 8/4/2 m near the snapshot
  centre to 16/8 m outside the inner patch without cracks. Per-tile dynamic distance LOD
  beyond two tiers remains optional if GPU measurements call for it.
- **The ground under a landuse polygon is drawn and then covered.** The cells wholly inside a
  polygon's top (`interiorCells`) could be left out of the ground mesh when landuse is drawn.
- **Ramps over steep ground and stacked decks are too steep.** Junctions are held at grade
  since 2026-12-12, so a lift or dig comes down within the roads, and its 6% is over the
  ground: on a 10% slope that is 16% in the world. Gullmarsplan's stacked decks
  (Johanneshovsbron at layer 4) climb at 20 to 36% where the deck fill is taken over the
  ground; taken in the world it was smooth but stepped 20 m at Skanstull's tube portal. See
  `logs/2026-12-12-complex-road-profiles.md`.
- **Profiles near Gullmarsplan and Skanstull depend on the snapshot's centre**, by up to 0.8 m
  and 1.5 m: lift and pin chains over a kilometre long reach the snapshot edge, where a
  junction loses arms. Everywhere else surveyed the heights are identical from shifted
  centres.
- **The datum solver still joins rails and roads** at a shared vertex, though the profile
  builder's nodes no longer do (2026-12-13). Kept apart there too, Johanneshovsbron's datum
  moved and Gullmarsplan stepped 11.5 m; see `logs/2026-12-13-road-profile-steps.md`.
- **One bridge's two carriageways at two heights** (`road:survey`'s `pairs`). Levelled
  2026-12-22 at Gröndal, Essingeleden and up to the forks at Gullmarsplan
  ([log](../logs/2026-12-22-decks-cut-where-they-part.md)). Left: five short stretches at
  Gullmarsplan, 2.2 to 3.7 m, and service roads at Tegelbacken, 2 to 3 m.
- **Two roads that part for different levels while they still overlap** are level only to where
  their kerbs part (2026-12-24, [log](../logs/2026-12-24-gullmarsplan.md)), and shorter than
  that where the ramp after it would be too steep: a step of what is left stays there.
  Gullmarsplan has the most. Letting every
  road of the knot give a little was tried and dropped: steps went, ramps steepened to 28%
  ([log](../logs/2026-12-23-merges-lines-and-railings.md)).
- ~~**A path that crosses a street on its deck dips to it and back.**~~ Eased 2026-12-23: a
  footbridge comes down to it at 5%, so the largest is 0.54 m, by Centralen, from 0.72.
- **Footways off the level of the bridge beside them** (`road:survey`'s `footways`): one left,
  2.1 m for 14 m at Gullmarsplan ([log](../logs/2026-12-22-footways-on-their-bridges.md)).
- ~~**Gullmarsplan's trunk road stood 20 m over the hill it lands on.**~~ Let down
  2026-12-22 on the finished heights (`overliftedRoads.ts`,
  [log](../logs/2026-12-22-overlifted-roads.md)), and 2026-12-24 what had been lifted to
  meet it, which lies on the ground ([log](../logs/2026-12-24-gullmarsplan.md)); the lift itself is still made as the next
  item says.
- **Gullmarsplan's roundabout decks pass 10 m under Nynäsvägen.** Johanneshovsbron's deck
  (layer 4) is filled at about 23 m over its datum all along. Its datum is not a straight
  line: flat at 37 m for the first 20 m off the Gullmarsplan hill, then falling to 11 m over
  the water. So the deck rises with the hill to 58 m where 49 m clears what is under it, and
  Nynäsvägen, a ground way continuing off it, is lifted 14 to 20 m. The roundabout's
  secondary decks (layer 1) then stand up to 10 m under it. Filling the deck in the world
  instead (the hull of target plus datum) made it worse: a stacked deck climbed at 455% and
  another stood 22 m short, so the fix is in the datum or in how stacked decks read each
  other, not in the fill alone. Keeping the deck's datum the straight line between its
  ends (the ground in its baseline instead) is the same fill and failed the same way
  (shortfalls 9 to 13). See `logs/2026-12-13-road-snap-levels.md`,
  `logs/2026-12-13-tunnel-stacks-and-slip-crossroads.md` and `logs/2026-12-13-road-seams.md`.
- **A tunnel's mouth bends in one line across the road.** Raised joints are curved
  (`roundJointsJob`, 2026-12-23), but rounding this dip raises the tube's floor into its
  headroom: the approach would have to be dug deeper instead
  ([log](../logs/2026-12-23-roads-carry-on-into-each-other.md)).
- **A crossing near a bridge end or a tunnel mouth lifts more than it digs.** Each is a short
  way that cannot reach a clearance within its grade, so it stands short:
  - Riddarholmsbron stands 5.4 m short over Centralbron, whose deck lift holds it 3.5 m
    up. Lowering that lift over the crossing span alone gained 0.4 m; Centralbron's grade
    holds the rest of the deck up around it (`logs/2026-12-13-road-seams.md`). (Bergshamra,
    listed here before, is the E18 going down its real cutting into the tunnel.)
  - At Kista, Haga norra (1.9 m) and Karolinska (2.0 m) a tube surfaces right under or beside
    the road over it in the OSM data. Danvik's 36 m tube and Täby's tubes (3.2 m) cannot get
    deep enough between their portals.
- ~~**A slip road out of a dug approach meets a deck 0.4 m below it** at Roslagstull.~~
  Done 2026-12-13: a seam up to 1.5 m at a node is closed to the higher way and eased back
  at 10% (`closeSeamsJob`, [log](../logs/2026-12-13-road-seams.md)).
- ~~**The road survey is a scratch tool.**~~ Done 2026-12-13: `pnpm road:survey`
  (`scripts/road-survey.mjs`) builds and measures the places surveyed since 2026-12-12, and
  no longer counts a merge of two tubes as a crossing short of clearance. See
  [the log](../logs/2026-12-13-tunnel-stacks-and-slip-crossroads.md).
- **Västerbron's north end lands its two carriageways 1.1 m apart.** The southbound's
  junction held at grade is 69 m out, past the 41 m within which one is let go
  (`releasedDeckJunctions`, 2026-12-15); further out, a release at Tumba stood a junction on a
  hillside with 16% ramps. Limit the release by the world grade its ramps would need instead.
  A partner deck with one long segment beside a lift also stands at the lift along all of it
  (`sideBySideDecks` lifts both ends); a vertex inserted beside the lift made tents instead.
  See `logs/2026-12-15-paired-carriageways-and-portals.md`.
- **Bridges are datum lines, not structures in the model.** The terrain model has no decks,
  so a bridge spans in a straight line between where its chain meets the streets; an arched
  bridge (Västerbron) is drawn flatter than it is, and a street the model has in a cut under
  an untagged deck dips into the cut with it.
- ~~**Tunnel approaches are no longer dug over real ground**: the cut is the model's. A
  vehicle cannot drive into a tunnel, which it could not see before either.~~ Done
  2026-11-17: a drivable road tunnel's approaches are dug again, as cuttings opened in the
  ground, and a vehicle drives through (`logs/2026-11-17-drivable-road-tunnels.md`). Not yet
  looked at with Hills on Real: see [tunnels and rails](tunnels-and-rails.md).
- **A few road tops still sit under the ground**: about 0.3% of upward faces at Sergels Torg,
  Nacka and Gamla Stan, worst 2m (the flat world, measured the same way, is 3% and 5m, its
  tunnel approaches). Not yet traced.
- **The bus's speed plan does not know about hills.** `buildRideProfile` (busRouting.ts)
  plans from the route's plan view alone (`LocalPoint`s, no heights), so the bus takes a
  climb and a descent at the speed it would take the same curve on the flat.
- **The player's shadow decals are flat quads** on whatever the ground is under their centre; on
  a steep street their downhill edge floats. (A traffic light's is laid along the slope.)
- **The far ground past 1.6km is coarse** (64m cells) and water there is still ground
  coloured, as the flat plane always was.

- **Road grading, measured 2026-12-07** ([log](../logs/2026-12-07-roads-level-tunnels-load.md)):
  minor-street samples with a cross-fall over 6% are 7.8% at Södermalm and 5.7% at Nacka
  (1.9% on the 8 m inner grid). What is left is mostly the 16 m grid: a two-lane street is
  narrower than a cell. Grading costs 125 ms at Nacka and 274 ms at Södermalm. Still
  unlooked at: how far the motorway class cuts into real hillsides, and whether major roads
  should also take the nearest-wins share where they run parallel.
- ~~**Small profile lifts make a ribbon with a lip**~~ Gone 2026-12-08
  ([log](../logs/2026-12-08-ramp-ends-railings-deck-curves.md)): main's coarser grid took
  the small lifts; the lip left was a ramp's far way under the deck threshold drawn as a
  ribbon, now drawn with the deck it carries on (`carriedOnDecks`).
