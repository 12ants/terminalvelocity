# Play

Scripted content, interaction, audio and the ground physics stands on. Part of the
[backlog](README.md); anything finished moves to [`progress/`](../progress/README.md) and gets
a `logs/` entry.

- The bus driver sends the player to Kaknästornet for a GPS, and there is none there yet: it
  needs a shop, the GPS as an item with something to do, and a beat for arriving.
- The opening ride is the only scripted content. Timetabled services, or a second route,
  would make the bus system feel like a network rather than a one-off.
- Bus shelters are scenery. `busRouting.ts` has no stop list, so the bus drives past its
  own stops without slowing, and the shelters carry no route number or timetable panel.
- The bonfire pills never react: they face the fire whoever is standing there, nothing
  they say persists across a reload, and the phone-for-GPS trade the story calls for needs
  a GPS item. The inventory exists since 2026-11-27 (`game/inventory/`), with a `key` kind
  for it; the phone is still a story flag, shown in the inventory, and nothing hands out a
  GPS yet (see [inventory](inventory.md)).
- Post boxes are scenery: nothing can be posted, and there is no letter to post. (Since
  2026-11-26 the abandoned stations, shops and diners are interactive on foot; see
  [places](places.md).)
- ~~Street furniture is placed per kind, against the road network only.~~ Done 2026-10-18:
  every generator asks one pavement-occupancy index per build (`pavementOccupancy.ts`), and
  the building half of the entry was already stale (`isPavementClear` has tested footprints
  for a while). What is still per kind: traffic lights stand where their crossing's island
  puts them and only add themselves to the index; the bus plans its stops by the same rule,
  so moving a head would move a stop line the bus brakes for. And the order in
  which two crowding shelters, post boxes or benches on different roads are walked still
  decides which stands. Only the lamps walk in an order of the roads' own geometry, so a
  restream can still swap which of two such stands at a tile seam.
- Audio: there is none at all.
- The ground the simulation stands on is the terrain, the streets and pavements as drawn on it
  (`streetFooting.ts`, since 2026-12-27), and a `RoadElevationProfile` wherever grade
  separation reaches (decks, the roads they clear, and the approach ramps between). A
  railway's gravel bed is not in it: a body on the track stands about 12 cm down in it.
- Footpath underpasses have no cut/portal geometry; road tunnels do since 2026-11-17 (see
  [tunnels and rails](tunnels-and-rails.md)). Bridge decks stand on piers now (2026-10-17,
  `bridgePiers.ts`).
- Bus shelters, post boxes and traffic signals now stand on the terrain under them
  (`standOnGround` in `threeWorld.ts`), mesh and collision frame alike. Shelters and post
  boxes skip any stretch of road lifted off the ground (2026-10-17, `sampleRoadLift`), and
  a crossing, with its lights, is only laid where both ways are on the ground.
  The objection recorded here — that a
  point query answers with the highest deck covering the point, and would hoist a shelter
  under a viaduct onto it — no longer holds on its own: `roadElevationAtPoint` now takes a
  `maxHeight` and answers with the highest surface at or below it. What is still missing is
  a *reference height* to hand it. A body has one (its own position); a piece of street
  furniture being placed does not, which is why the properly-keyed fix is still to carry the
  road and distance-along each placement came from, the way `LampSurface.deckHeightAlong`
  is.
- ~~Freecam's look controls barely respond.~~ Fixed, but not for the reason recorded here:
  the yaw/pitch refs are *not* re-seeded every frame (the seed is guarded by
  `freecamSeedPendingRef`). The look was integrated against the physics-capped
  `min(rawDelta, 0.05)`, so below 20fps each frame contributed at most 50ms of turn however
  long it really took — which is why it only ever looked broken on a slow machine. See
  `docs/logs/2026-09-03-camera-dials-and-mode-fixes.md`.
- ~~`buildRoadElevationProfiles` runs whole between two yields of the surface build.~~ Done:
  it is a generator the surface build delegates to with `yield*`, and the longest unyielded
  stretch went from 12.5ms to 2.7ms at 3070 nearby roads — under the 4ms play budget, where
  it was 3x over
  (`performance/2026-09-04-road-elevation-slicing.md`).
  What remains: `indexRoads` (4.6ms at that size) is now the longest single block inside it,
  and slicing further means making that shared helper a generator too — not worth doing
  until something measures it as the binding constraint.
- Road decks level with each other still flicker where they overlap, except a pavement's
  on its carriageway (2026-10-30), and two one-way decks under the band they share, either
  direction (2026-10-31). That leaves two-way decks, a road under construction on its
  neighbour, same-way overlaps shorter than 20m (8-12m at the trunk interchange at
  18.0577E 59.3289N), and two same-way carriageways of one kind and width under half a
  width apart, taken for a way and its tile-seam copy (`isTwin`). Where several decks meet their ramps (the street bridge
  at 18.2241E 59.3143N), their ends stand in a stack of offset rectangles.
- A lifted way's stub is trimmed where it carries straight on into the next way
  (2026-10-31, `trimJoinedStubs`), so it no longer stands over that way's surface on a
  slope. A fork keeps its whole stub, and with it a step of the next way's grade times
  half its width over the way it carries straight on into: of the steps over 5cm left,
  115 of 144 around Sergels Torg. Ends at a node a third way runs through keep theirs too.
- Two footpaths near the start dip under the ground they cross (18.1841E 59.3154N, by
  5.5cm; 18.1742E 59.3166N, by 0.5cm). Where a corner's exact miter runs past its own
  sides, `insetRing` still clamps it, and the drawn bank tops out nearer the corner than
  the solved ground does (2026-10-31).
- Zebra crossings (`roadCrossings.ts`, 2026-10-29) stripe every footpath crossing of a
  primary, secondary or tertiary street at grade. The tiles carry no `crossing=*` tag, so
  one mapped as unmarked or signal-controlled is striped all the same, and a residential
  street gets none even where it is marked.
- Water across seams (`WorldArea.seams`, 2026-10-29) leaves some cases open:
  - **An edge is judged at its middle.** One that runs only partly over another water
    polygon is wholly a shore or wholly a seam, whichever its middle is.
  - ~~**Two copies of one lake can stand at different heights.**~~ Done 2026-12-23 for the
    surveyed level (`terrain/waterLevels.ts`). With the landuse relief on, each copy still
    takes the tallest mound round its own vertices.
- ~~Water polygons are not cut into the terrain.~~ Done 2026-12-23: the ground is open over
  them, with a bank and a bed (`terrain/waterOpening.ts`, `waterBasin.ts`). The bed drawn is
  flat, 1.2 m down, and not the shelving one a body wades on (`waterIndex.ts`).
- The bus still drives across water: it is autopiloted along a routed path, so the fix
  belongs in routing (a road crossing water without a bridge tag) rather than in a movement
  state. A car in the water also sinks straight down from where it stopped rather than
  floating and drifting first — buoyancy would have to reach the physics layer.
- The car's drowning sequence cannot be reached by playing: car mode is off
  (`CAR_ENABLED = false` in `terminalVelocityRuntime.tsx`). It is wired and tested and takes effect
  the moment the car is put back in the scene.
- ~~The terrain relief is derived from landuse kinds, not from any elevation model.~~ Real
  topography now lies under it (elevation.ts); the relief stays as the landuse's texture.
- ~~`terrainHeightAt` is a linear scan and the physics asks it ~200 times a tick.~~ Stale
  as written: nothing on a hot path calls the linear form any more. `buildTerrainIndex` /
  `terrainHeightAtXZIndexed` (2026-08-05) cover the physics tick and the world build, and
  `buildRoadElevationProfiles` was the last holdout (2026-09-04). What is still true is the
  *shape* the entry proposed — the index is a separate value the callers each hold rather
  than something a `TerrainSurface` owns, which is the "nothing owns the terrain profile"
  item just below.
- Nothing owns "the terrain profile": the renderer builds one from `nearbyParks` and the
  runtime builds another from every park in the snapshot. They agree today only because
  both take the same settings, and the `settings` parameter is defaulted, so forgetting it
  silently yields a *different ground* rather than a type error.
- `registerWorldProps` reconstructs the instance layout `createObjectInstances` already
  knew (`OBJECT_DEFINITIONS` mirrors its definition list, including kind ordering, linked
  only by a formatted mesh name). Having the builders return their own index map would
  delete both that table and the tree special case.
- `carryDrivenBody` in `terminalVelocityRuntime` is a kinematic body type implemented against engine
  internals, including parking a hidden bus at y=-1000 because bodies cannot be disabled.
  It belongs in `physics/rigidBody.ts` as a real body type.
- Backlog item 15's stable/tranquilizer/horse landed only as pure, unit-tested logic:
  `src/world/procedural/siteStable.ts`,
  `src/game/vehicles/horseBody.ts`, `src/story/storyRuntime.ts`, and
  `src/story/projects/stable-quest.json`. The horse is in the game and ridden (see
  [stable and horse](../progress/stable-and-horse.md)).
  Still genuinely unwired: no stable mesh is spawned in the scene, and the quest beats are
  not hooked to real player proximity. `storyRuntime.ts` is also a minimal flag store, not item 11's
  intended runtime, and should be absorbed into a real one when it exists rather than
  grown alongside it. See `docs/logs/2026-08-04-stable-tranquilizer-horse.md`.
- The physics tick is not substepped. A boosted car (up to 150 m/s, versus 43cm of travel
  per 60Hz tick at ordinary speed) gets a ray-swept fallback past 50 m/s (`world.ts`),
  one ray from its centre along its motion, which stops it at a post dead ahead but not at
  one only a corner of the car clips. Fine while boost is a debug-flight affordance;
  needs substepping if it stops being one. (cannon-es, the engine from 2026-10-29 until
  it was removed on 2026-11-06, substepped to 0.4 m of travel.)
- Rays (`world.raycast`) and the character controller walk every body's bounds on every
  call. Since building colliders follow their footprints (2026-11-06) there are about three
  times as many building bodies, 1,262 within 140 m of the Gamla Stan start against 283:
  still hundredths of a millisecond a pass, but a query of the static broadphase grid would
  take the body count out of it.
- The road setting in Settings > World (Main, Streets) does not reach the bus routes, which
  are found over their own fetch of the map, so a bus can drive down a street that is not
  drawn.
- The bus is positionally driven rather than a free body: it can knock things over but
  cannot itself be pushed, tipped or crashed.
- ~~`applyTeleport` places the pill and the blob at a literal `y = 0`.~~ Fixed: all three
  bodies are set down through `settleOnSurface`, the same rule the sinking-car ejection
  uses, so a teleport onto a mound stands on it and one into open water starts you
  swimming. The car also kept its *old* height, so arriving from a bridge deck left it
  hanging over the street it landed on; it now samples the ground and re-syncs its body.

- Spawned library models (`12ants/models`) carry no collision frame. Orientation is now
  fixable in the picker (*Tip last* turns a Z-up asset upright and re-fits it) but is not
  remembered: spawn the same model again and it is back on its end. Per-model metadata
  belongs in the models repo, not here. Only rotation about X is offered.
- The model catalogue's *discovery* path is unverified: `api.github.com` is blocked from
  this sandbox, so only the baked-in fallback has been exercised. Worth confirming in a real
  browser that the listing loads and that a model added to the repository appears without a
  redeploy.

### Playing away from Stockholm

Since 2026-11-17 a game can start or be teleported anywhere on the globe, played from an
origin of its own (`game/worldOrigin.ts`,
`logs/2026-11-17-spawn-anywhere.md`). What that
left undone:

- The map has no search. A place is found by zooming out and panning to it, or since
  2026-12-27 by a link with its name (`/tokyo`, `game/placeLookup.ts`). A search box on the
  map could ask the same Nominatim, on submit only: its terms forbid asking as one types.
- ~~Open sea, and anywhere else with too little map data, gets the preview grid's made-up
  city (`mergeWithPreview`), not water.~~ Done 2026-11-28: the grid is only for a load with
  nothing at all (`hasMapData`); the mid-Atlantic is sea, and the player swims.
- The origin is fixed for the page. A teleport further than 50 km reloads onto a new one,
  but driving or flying that far in one go does not: the squeeze and the float32 steps grow
  with the distance (about 1.3% and a few millimetres at 50 km, far worse at 500 km). Moving the
  origin under a running world means shifting every body, route, cache and index at once.
- The stamina collection is only kept at home. Away, the session keeps the maximum earned
  and starts the collection empty, and what is picked up there is gone on the next load:
  its item ids are squares of another origin's frame.
- Reloading the page away from home goes back to the title screen in Nacka, as reloading
  anywhere always has; only a far jump's own reload, or a load, lands away.
- Everything authored stays in Stockholm: the opening ride, the story's places, the phone.
  The bus planner should route anywhere (it plans in WORLD_ORIGIN's frame) but has not
  been tried away from home.
- The elevation lattice near the date line has not been checked: the vector tiles and the
  local frame wrap across it, `elevation.ts`'s `tileRange` may not.
- `e2e/far-start.spec.ts` is not tagged `@lean`: it fetches Paris from openfreemap, and the
  lean slice runs offline from the shipped tiles.
- Surveyed in twenty places on 2026-11-28; what that
  left as it was:
  - ~~**Which side of the road traffic keeps to is not known.**~~ Done 2026-11-28: read
    off the snapshot's dual carriageways (`drivingSide.ts`; right at all five right-hand
    places tried, left at all seven left-hand ones), and the bus and the signal heads keep
    to it. At home both had been on the left. Left as it was: **the bus's doors are on its
    right** whatever the side, so where traffic keeps left they open toward the
    centreline; mirroring the bus means its shell, the door walk and the set-down.
  - **Facades are painted Stockholm's colours.** `FACADE_PIGMENTS` reads a mapped `red` as
    Falu red and `yellow` as ochre plaster wherever the building stands, and the palettes
    for unmapped walls are the stone city's. Cairo's and Dubai's sandstone, Lisbon's tiles
    and Mumbai's whitewash all come out Swedish.
  - **Trees are the same everywhere**: no palms in Rio or Dubai, and no street trees on a
    boulevard, which the tiles do not carry.
  - **A floating building part is not drawn floating.** Over another building it is drawn
    from the ground, inside that building; over open ground it is left out if thin
    (`buildingParts.ts`), so Central's covered walkways and Midtown's skybridges are gone
    rather than walls across the street. Starting a building above the ground means a
    soffit, no doors or foundations, and colliders from its floor up.
  - **An outline its parts cover less than 80% of still swallows the lower parts inside
    it**, where it is the taller.
- The loose horses are each player's own: two players in one field see them doing different
  things, and a horse taken by one is still there for the other. The leap clears what is
  under the hooves but not a wall, which stops the horse at any height below its top.
