# World start location

Part of the [progress folder](README.md). 

- Everything the title starts plays in the one world loaded behind it, since 2026-12-25: NEW
  GAME's bus, road trips and rooms all begin at `START_PLACE` (18.141016, 59.322766), open
  grass by a road through the woods of southern Djurgården. The page is not reloaded. Nacka is
  still the origin, and only that. See `docs/logs/2026-12-25-one-world-from-the-title.md`.
- NEW GAME's bus rides 1.6 km from there to the Rosendal meadow, where the horse stands
  (`OPENING_RIDE`). See `docs/logs/2026-12-25-bus-ride-on-djurgarden.md`.
- Links that start the game (2026-12-27, `game/startLink.ts`): `/new` a new game on the
  default settings, `/test` the automatic speed test, `/me` where the player really is, any
  other single name the place Nominatim finds by it. "Travel to my location" in the menu goes
  there during play. See `docs/logs/2026-12-27-links-that-start-the-game.md` and
  `docs/logs/2026-12-27-travel-to-my-location.md`.
- Anywhere in the world (2026-11-17): the title's MAP and the map in play take a place
  anywhere on the globe, walking, driving or flying. Every LocalPoint is measured from
  `WORLD_ORIGIN` (`game/worldOrigin.ts`), chosen once per page: `START_LOCATION` within
  50 km of it, so all of greater Stockholm plays exactly as before, and the place itself
  anywhere further. A jump beyond 50 km of the running origin leaves the place, the hour
  and the vehicle as a resume and reloads onto an origin there; a load of a save made far
  away does the same. Measured from Nacka, Tokyo had put the walker 7,000 km from the
  origin, shredded by float32 steps, with no world loaded round it; it now stands in
  Shibuya. The local frame wraps across the date line, the opening ride is not planned away
  from home, and the stamina collection stays home's (away, a session keeps the maximum and
  writes nothing back).
- Built anywhere (2026-11-28): twenty places surveyed, from Midtown and Central to Lagos and
  Taveuni on the date line, built in Node from the live tiles and seen in the browser. A
  way that ends on another meets it there rather than crossing it (`CROSSING_END_TOUCH`):
  Amsterdam's canal bridges stood 5 m up over the quay streets at their feet, and ways
  raised over 3 m fell from 1,002 to 172 there, 242 to 16 in Venice, 272 to 146 at Sergels
  torg. A landuse contour drawn twice is drawn once, which took the Étoile's worst slice
  from 613 ms to 59 ms. Tunnel parapets build in slices. An outline its parts cover is left
  to them, and a thin part floating over open ground is left out instead of standing as a
  wall across the street (`buildingParts.ts`: Central's walkways, the London Eye's
  capsules). Landuse is opened over water as the ground mesh is, so
  Amsterdam's canals are water again on real ground, and a protected area is no longer drawn
  as a park. A hidden way on a lower layer (a station's passage) no longer lifts the
  streets over it, and the open sea loads as sea instead of the preview grid's city. The
  side traffic keeps to is read off the dual carriageways, and the bus and the signal heads
  keep to it: right at home, where both had been on the left. A
  partition too big for one slice is cut in 96 m cells. The noon sun stands
  higher nearer the equator and in the north south of it (`sunPathFor`).
- Previously: the game started in Nacka (18.176857, 59.309383), 3.25 km along the previous opening
  route, 6.2 km from Gamla Stan instead of 8.9 km (2026-10-29). The ride from there is
  that route's tail, 1.8 km to Ryssbergen South, on tiles already shipped. See
  `docs/logs/2026-10-29-cannon-physics-camera-and-start.md`.
- Previously: the game started on the verge of Saltsjöbadsleden's inbound carriageway, in the woods
  south of Saltsjö-Duvnäs (18.213936, 59.293055), so the opening ride heads in to the city
  on a sparse road from its first metre: over its first 2 km the heading's mean cosine
  toward Gamla Stan is 0.97 (min 0.93) with 0.6 buildings within 80 m on average, on
  drawn carriageway, with the traffic, round corners the bus can take. The ride is 5.0 km
  (435 s) to Ryssbergen South, unchanged. Picked by routing ~2000 sampled road points
  with the real router and scoring their first 2 km; `openingRide.test.ts` asserts the
  brief on the cached tiles, and fails it from the old Nathorstvägen start. The tile
  cache gained 11 tiles. See `docs/logs/2026-10-24-opening-ride-into-the-city.md`.
- A car can now be spawned on demand from the `CAR` HUD button (and a matching row in the
  world settings panel). The world still opens with no car — `CAR_ENABLED` stays `false`
  — but boarding and the enter prompt now read a live `carSpawnedRef` instead of that
  constant, so the button puts the existing car within reach and lets it be driven. Its
  physics body joins the world only when it is summoned (2026-11-09): until then it was an
  invisible, solid car at the origin and beside each bus stop the player got off at.
  Pressing it again recalls the same car rather than adding another. See
  `docs/logs/2026-09-03-spawn-car-button.md`.
- The game starts at a roadside spot on Nathorstvägen in Hammarbyhöjden, picked at random
  (seed 20260905) and verified against the shipped tile cache with the repo's own
  predicates: out of water and buildings, beside a bus-drivable street that is neither a
  driveway nor a tunnel, and with the opening ride provably routable to Ryssbergen. The
  disabled car is no longer added to the scene, and the horse feature no longer adds its
  placeholder or loads its GLB, so neither vehicle spawns into the opening world. See
  `docs/logs/2026-08-13-highway-start-without-car-or-horse.md` for the vehicle half.
- `START_LOCATION` (and the opening ride departing from it) moved from Nacka Forum
  (48 buildings in its z14 tile) to a real road on Ryssbergen's northern edge
  (18.147349, 59.322186; 10 buildings in its tile) — picked against live OpenFreeMap
  tile data, not guessed. The opening ride's destination moved with it, to a real road
  120m from the bonfire camp (`CAMP_LOCATION`) instead of Krukmakargatan 6km away, so the
  ride stays short and low-density end to end rather than crossing back into the dense
  corridor it was moved to avoid. `TELEPORT_LOCATIONS`, shipped tiles, and the
  precomputed `ryssbergen-north` `WorldData` area all re-derive from config as designed —
  no committed tiles needed re-fetching, since the existing cache already covered the new
  points. See `docs/logs/2026-08-06-relocate-start-to-ryssbergen.md`.
