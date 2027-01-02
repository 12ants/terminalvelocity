/** Shared world model: the common shape every data provider normalizes into, and threeWorld renders from. */
import type { WorldElevation } from '@/world/terrain/elevation';

export type WorldSource = 'maplibre';
export type { WorldInspectionRecord } from './inspection';

export interface LngLat {
  lng: number;
  lat: number;
}

export interface LocalPoint {
  x: number;
  z: number;
}

export interface ChunkKey {
  z: number;
  x: number;
  y: number;
}

/**
 * Normalized vertical placement of a road segment, derived from OSM `structure`/
 * `brunnel`/`bridge`/`tunnel` tags at the provider boundary (see
 * `roadElevationProfile.ts`'s `normalizeRoadStructure`) rather than read ad hoc by each
 * consumer. `'ford'` is grouped with `'ground'` for elevation purposes — both cross at
 * grade — but kept distinct because it is real source evidence, not a guess.
 */
export type RoadStructure = 'ground' | 'bridge' | 'tunnel' | 'ford';

export interface WorldRoad {
  id: string;
  kind: string;
  width: number;
  points: LocalPoint[];
  /** Normalized bridge/tunnel/ford/ground state. Defaults to 'ground' when absent —
   * older fixtures and the preview grid don't set this. */
  structure?: RoadStructure;
  /** OSM `layer`: ordering evidence only, not meters. Defaults to 0. */
  layer?: number;
  /** One-way traffic, as OpenMapTiles' `oneway` carries it: 1 when traffic may only
   * follow the order of `points`, -1 when only against it. Absent means two-way. */
  oneway?: 1 | -1;
  /** A slip road: OpenMapTiles' `ramp`, OSM's `*_link`. Drawn a lane wide rather than as
   * its class's carriageway. Absent means an ordinary way. */
  ramp?: true;
  /** A flight of steps: OpenMapTiles' `subclass=steps` under `class=path`, OSM's
   * `highway=steps`. A path like any other in kind, so it is paved, linked and walked as
   * one; drawn as a flight where the ground has a slope (stairways.ts). */
  steps?: true;
  /** A pedestrian street: OpenMapTiles' `subclass=pedestrian` under `class=path`, OSM's
   * `highway=pedestrian`. A path in kind, paved at a street's width where the city is built
   * up (threeWorld.ts' repavePaths), since Drottninggatan is a street without cars, not a
   * footpath down the middle of one. */
  pedestrian?: true;
  /** A platform mapped as a line rather than an area: OpenMapTiles' `subclass=platform`
   * under `class=path`. Still a path; one beside a track is also raised as a platform
   * along it (platforms.ts' platformLineAreas). A closed one is read as the area it
   * outlines and is no road at all. */
  platform?: true;
  /** OSM `surface` tag where the vector tile carries one (e.g. `cobblestone`, `sett`,
   * `gravel`, `dirt`, `wood`). Absent means the class's default surface. */
  surface?: string;
}

/**
 * A linear waterway from OpenMapTiles' `waterway` layer (stream, canal, river, ditch,
 * drain) drawn as a terrain-draped ribbon where no polygon water sheet already covers it.
 */
export type WaterwayKind = 'river' | 'canal' | 'stream' | 'ditch' | 'drain';

export interface WorldWaterway {
  id: string;
  kind: WaterwayKind;
  width: number;
  points: LocalPoint[];
  /** Present when the map marks the channel seasonal/intermittent. */
  intermittent?: true;
}

/**
 * A rail line, kept apart from the roads (which a bus routes over and a pavement lines) so
 * a train can run on it later. `kind` is OpenMapTiles' `subclass` where it has one: rail,
 * subway, light_rail, tram, narrow_gauge, funicular, monorail, preserved.
 */
export interface WorldRailway {
  id: string;
  kind: string;
  points: LocalPoint[];
  /** As WorldRoad's: bridge, tunnel, ground. Absent means ground. */
  structure?: RoadStructure;
  /** OSM `layer`: ordering evidence only. Absent means 0. */
  layer?: number;
  /** OpenMapTiles' `service`: yard, siding, spur, crossover. Absent on a running line. */
  service?: string;
}

export interface WorldBuilding {
  id: string;
  height: number;
  /** Height above ground where an elevated building part starts (OSM `min_height` /
   * OpenMapTiles `render_min_height`), metres. Absent or 0 means grounded. */
  minHeight?: number;
  rings: LocalPoint[][];
  properties: Record<string, unknown>;
  appearance?: WorldBuildingAppearance;
  /** The building this one is a part of, for a tower the map gives no colour standing in a
   * lower building that has one: it is painted as that one is (buildingDuplicates.ts). */
  partOf?: Pick<WorldBuilding, 'id' | 'height' | 'properties' | 'appearance'>;
  entrances?: WorldEntrance[];
  /** A church tower's spire, metres over `height`, which is then where its walls end: the map
   * gives one height, to the tip (buildingDuplicates.ts). Absent on everything else. */
  spire?: number;
  /** Per edge of the outer ring, from corner i to the next, whether it is the wall between
   * this house and the one beside it (blockRoofs.ts). Absent where none is. */
  partyEdges?: readonly boolean[];
  /** The id of the WorldPlace this building houses. Such a building is drawn and made solid
   * by the place (an enterable shell with its interior), never by the facades, the skyline
   * or the building colliders; everything that only needs to keep out of it (pavements,
   * lamps, shelters, a spawn) still sees it as the building it is. Absent on every other. */
  place?: string;
}

export interface WorldBuildingAppearance {
  buildingKind?: string;
  buildingUse?: string;
  material?: string;
  wallColor?: string;
  roofShape?: string;
  roofMaterial?: string;
  roofColor?: string;
  levels?: number;
  houseNumber?: string;
}

interface WorldEntrance {
  point: LocalPoint;
  tags: Record<string, unknown>;
}

export interface WorldArea {
  id: string;
  kind: string;
  /** What covers the ground, finer than `kind` where the map says: the OSM tag under the
   * class (OpenMapTiles' `subclass`), so a `grass` is a park, a meadow, scrub, a flowerbed,
   * allotments or a golf course. Absent where the map says no more than the class. Only how
   * the ground looks follows it (its colour and pattern); its relief and the trees on it
   * stay the class's, so the ground under a car or a tree is the same with or without it. */
  cover?: string;
  rings: LocalPoint[][];
  /** Multiplier on the trees this landuse kind is scattered with (see vegetation.ts),
   * 0..2. Absent means 1. No provider sets it; the world generation settings do. */
  treeDensity?: number;
  /** Water only: per ring, which edges have more water beyond them rather than a shore, edge
   * `i` running from vertex `i` to the next. A polygon cut at a tile seam goes on in the
   * next tile's copy, and two polygons the map splits a lake into meet along an edge they
   * share; neither is a shoreline, and neither gets shallows, foam or a shelving bed.
   * Absent, or a ring's entry absent, means every edge is a shore. */
  seams?: Array<boolean[] | undefined>;
}

/**
 * A paved area the map draws as a polygon rather than a way: a pedestrian square, a
 * footway's area, a platform. OpenMapTiles carries them in `transportation` under class
 * `path`, subclass `pedestrian`, `footway`, `path` or `platform`. Only those on the ground:
 * one tagged bridge or tunnel, or on another layer, stands on something this world does
 * not build under it.
 */
export interface WorldPlaza {
  id: string;
  /** `square` for a pedestrian or footway area, `platform` for a platform. */
  kind: 'square' | 'platform';
  rings: LocalPoint[][];
}

export interface WorldLabel {
  id: string;
  text: string;
  point: LocalPoint;
  category?: string;
  detail?: string;
  /** A street's name only: the way the street runs here, a unit vector. */
  along?: LocalPoint;
}

export interface WorldObject {
  id: string;
  kind: string;
  point: LocalPoint;
  properties: Record<string, unknown>;
}

/**
 * An oriented rectangle on the ground: `angle` turns its local x axis from world x, so local
 * x is (cos, sin) and local z (-sin, cos) in x/z, as orientedRect.ts's. A place's rectangles
 * are turned so their local +z is the side facing the street.
 */
export interface PlaceRect {
  center: LocalPoint;
  angle: number;
  halfWidth: number;
  halfDepth: number;
}

/** What a place is inside: a filling station's shop, a shop, or somewhere to eat. */
export type PlaceKind = 'fuel' | 'shop' | 'diner';

/**
 * A mapped amenity the player can walk into, abandoned like the rest of the city
 * (world/places/placeSites.ts): a filling station with its forecourt, or a shop or a diner
 * standing in a building of its own. Drawn and made solid by the place layer, in place of
 * the building it is in (WorldBuilding.place).
 */
export interface WorldPlace {
  id: string;
  kind: PlaceKind;
  /** OpenMapTiles' subclass of the POI it came from: fuel, convenience, kiosk, cafe... */
  use: string;
  /** The POI's name, when the map has one. */
  name?: string;
  /** The building, fitted with a rectangle whose +z side is the front, with the door. */
  shop: PlaceRect;
  /** The building's height: the top of the shell's walls. */
  height: number;
  /** The WorldBuilding it is drawn in place of: the mapped one it was found in, or one added
   * for a station the map has no building for. */
  buildingId: string;
  /** A filling station's canopy over its pumps, in front of the shop. Absent where there was
   * no room for one, and on every other kind. */
  canopy?: PlaceRect;
}

/** A point OpenStreetMap gives a height: its node's `ele` tag. */
export interface WorldHeightTag {
  id: string;
  point: LocalPoint;
  /** Metres over the sea, as tagged. */
  ele: number;
  name?: string;
}

/** A ship lying at its quay for good, from its footprint (mappedShips.ts). */
export interface WorldShip {
  id: string;
  /** Its middle, and the way it lies: either end may be the bow. */
  x: number;
  z: number;
  heading: number;
  length: number;
  beam: number;
}

export interface WorldData {
  source: WorldSource;
  /** The precomputed area file this snapshot was read from, by its content: what the surfaces
   * planned with it at deploy are matched to (roads/surfaceBake.ts). Absent on any other. */
  areaId?: string;
  roads: WorldRoad[];
  /** The footways left out of `roads` by the world settings (worldGeneration.ts), for where
   * they cross a street. Absent is none. */
  hiddenWalks?: WorldRoad[];
  buildings: WorldBuilding[];
  water: WorldArea[];
  /** The ships taken out of `buildings` (worldGeneration.ts). Absent is none. */
  ships?: WorldShip[];
  parks: WorldArea[];
  labels: WorldLabel[];
  /** Every street's name, at points along it, and every named place, where `labels` is a
   * short list the HUD ranks several times a second and a city centre fills many times
   * over. Absent on older fixtures and cached areas: ask `labels` instead. */
  names?: WorldLabel[];
  /** The parts of town and the places near, each a point with its kind (suburb, island) in
   * `detail`. Absent is none: every older fixture and cached area. */
  districts?: WorldLabel[];
  objects: WorldObject[];
  /** Linear waterways (WorldWaterway). Absent is none: every older fixture and cached area. */
  waterways?: WorldWaterway[];
  /** Rail lines (WorldRailway). Absent is none: every older fixture and cached area. */
  railways?: WorldRailway[];
  /** The places that can be walked into (WorldPlace). Absent is none: every older fixture
   * and cached area. */
  places?: WorldPlace[];
  /** Squares and platforms (WorldPlaza). Absent is none: every older fixture and cached
   * area. */
  plazas?: WorldPlaza[];
  /** Points whose height is in the map (WorldHeightTag). Absent is none: every older fixture
   * and cached area. */
  heights?: WorldHeightTag[];
  /** The ground under the snapshot (terrain/elevation.ts), when it could be loaded. Absent
   * is the flat world: every fixture, the preview grid, and a load whose elevation tiles
   * all failed. Never written into the precomputed area JSON, which is attached to it
   * after it is read. */
  elevation?: WorldElevation;
}

/**
 * Separate poll radii per data category: roads and terrain (parks/water) are cheap to
 * render per unit area and matter over a much longer visible/driving distance than
 * buildings, whose dense per-instance geometry is the expensive part — so buildings stay
 * clipped close to the camera while roads/terrain are fetched from a much wider area.
 */
export interface WorldDataRadius {
  buildings: number;
  terrain: number;
}

/**
 * Asks a provider to cover a *route* rather than a disc: everything within `padMeters`
 * of the straight line from `from` to `to`.
 *
 * A long bus route needs road data along its whole length, and covering that with a
 * radius around its midpoint fetches an order of magnitude more area than the route
 * crosses — then, once a provider's own fetch cap trims that area, drops exactly the
 * two ends the route has to start and finish on.
 */
export interface WorldDataCorridor {
  from: LngLat;
  to: LngLat;
  padMeters: number;
}

export interface WorldDataProvider {
  readonly source: WorldSource;
  load(
    center: LngLat,
    radius: WorldDataRadius,
    signal: AbortSignal,
    origin?: LngLat,
    corridor?: WorldDataCorridor,
    // Defaults to 'background' when a corridor is given and 'foreground' otherwise — the
    // usual case (route-finding vs. the world on screen). A caller streaming a *rendered*
    // corridor (the bus's own route, a leg ahead) is foreground work despite the shape,
    // and passes this explicitly rather than being starved behind background traffic.
    priority?: 'foreground' | 'background',
  ): Promise<WorldData>;
}
