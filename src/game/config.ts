/**
 * Where the world begins, what the opening ride is, and the teleport presets.
 *
 * START_LOCATION is not just a spawn point: it is the home *origin* of the local meter
 * coordinate system every other module works in (see `world/geo.ts`), the one every page
 * played anywhere in greater Stockholm measures from. A page played far from it measures
 * from an origin of its own, WORLD_ORIGIN (`game/worldOrigin.ts`), and code that converts
 * between lng/lat and LocalPoints uses that, never this. Moving either moves the whole
 * world's frame of reference, so anything that stores a LocalPoint across a change of
 * origin is storing a point that no longer means what it did. The stamina save does, and
 * is kept to the home frame for exactly that reason (staminaSave.ts); everything else
 * (routes, spawns, the stream anchor) is derived per page.
 */
export const START_LOCATION = {
  /**
   * The verge of the secondary road through Nacka, 3.25km along the old opening ride
   * from Saltsjöbadsleden: the journey starts here, 6.2km from Gamla Stan rather than
   * 8.9km, where the road has already turned west toward the city and the woods have
   * given way to the first buildings.
   *
   * Picked on the old ride's own route, so the ride from here is that route's tail and
   * every tile it needs is already in the shipped cache. Its candidates were the points
   * 15-22m either side of that route every 50m, kept only where `randomSpawn.ts`'s
   * `isSafeSpawnPoint` holds (outside water and every footprint) and the nearest
   * bus-drivable way is drawn, at grade, not a service road or a construction way, and
   * 10-30m off: a short walk to the bus, which boards beside the player, so the bus the
   * cinematic films is the one beside them. This one is 15m from its carriageway with two
   * buildings within 80m.
   *
   * `tests/game/vehicles/openingRide.test.ts` holds the ride to all of this on the
   * shipped tiles. The previous start, on Saltsjöbadsleden in the woods south of
   * Saltsjö-Duvnäs, and why it was chosen, is in
   * docs/logs/2026-10-24-opening-ride-into-the-city.md.
   */
  lng: 18.176857,
  lat: 59.309383,
} as const;

export const START_LOCATION_NAME = 'Nacka';

/**
 * Where the player stands when the game opens on its title, and so where a road trip starts:
 * open grass on Djurgården, with trees round it, a path beside it and a road close by.
 * NEW GAME is the exception: its bus leaves from START_LOCATION (OPENING_RIDE), whose
 * world it loads instead.
 *
 * A place and not an origin: it is played from START_LOCATION's frame like the rest of
 * Stockholm, so moving it moves nothing else.
 *
 * Picked to be sparse, which is also what makes it quick: no building within 200m and some
 * thirty within 450m. `tests/game/startPlace.test.ts` holds it to that on the shipped tiles.
 */
export const START_PLACE = { lng: 18.13032, lat: 59.3266 } as const;

export const START_PLACE_NAME = 'Djurgården';

/**
 * The ride the game opens on: west through Nacka toward the city to Ryssbergen, ending
 * about 200m from the bonfire camp. The destination is unchanged — only the departure
 * moved, so the story arrives where it always did.
 *
 * The route itself is not stored here. It is resolved at startup from live road data
 * (see `busCorridor.ts`), because a hard-coded polyline would drift out of agreement
 * with the world actually rendered around it the first time the source data changed.
 * These two points and the label are the whole of the fixed part.
 */
export const OPENING_RIDE = {
  from: START_LOCATION,
  to: { lng: 18.149222, lat: 59.313816 },
  destinationName: 'Ryssbergen South',
} as const;

/**
 * How far each world-data category is polled from, per WorldDataProvider.load. The tiles
 * fetched cover the terrain radius, which holds every layer, so this is only how much of
 * what was decoded is kept.
 *
 * Buildings reach far enough to fill the skyline (threeWorld's far tier, out to 850m with
 * the PS2 look and 1000m on the balanced tier) on every side of a player who has just
 * restreamed, which leaves them 420m behind the centre (see predictStreamCenter), and as
 * far again once a fast player's snapshot goes in (streamLeadMeters is its centre's lead
 * and the time it takes to build both). At the
 * old 560m only 140m behind them survived a restream, and buildings stopped a few blocks
 * out while the roads carried on to the horizon. The extra buildings are a tenth of a
 * snapshot: the roads and landuse are the bulk of it.
 */
export const WORLD_DATA_RADIUS = {
  buildings: 1_300,
  terrain: 1_500,
} as const;

/**
 * Half-width, metres, of the ribbon fetched along a bus route ahead of the bus. Its own
 * figure rather than the building radius it used to share: the committed tile cache was
 * prefetched at this width (scripts/prefetch-world.mjs), and a wider ribbon would only
 * fetch more tiles for buildings the skyline shows under the fog.
 */
export const ROUTE_CORRIDOR_PAD_METERS = 560;

/** Where the title screen's map opens: the middle of Stockholm, not the start place, which
 * is out in Nacka and would leave the city off the edge of the first view. */
export const STOCKHOLM_CENTER = { lng: 18.0686, lat: 59.3293 } as const;
/** The zoom it opens at: the whole city, from Djurgården to Kungsholmen, in one view. */
export const STOCKHOLM_MAP_ZOOM = 11.5;

export const TELEPORT_LOCATIONS = [
  { label: START_LOCATION_NAME, lng: START_LOCATION.lng, lat: START_LOCATION.lat },
  { label: OPENING_RIDE.destinationName, lng: OPENING_RIDE.to.lng, lat: OPENING_RIDE.to.lat },
  { label: 'Sickla', lng: 18.1268, lat: 59.3062 },
  { label: 'Gamla Stan', lng: 18.0717, lat: 59.3257 },
  // Beside the phone lying on the plaza (phonePickup.ts), on open paving. The old point,
  // 18.0652 59.3326, was the middle of the fountain round the obelisk.
  { label: 'Sergels Torg', lng: 18.064672, lat: 59.332438 },
  // The very point the game opens on, so that both are the one precomputed area.
  { label: START_PLACE_NAME, lng: START_PLACE.lng, lat: START_PLACE.lat },
] as const;
