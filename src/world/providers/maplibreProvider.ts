/**
 * Interprets MapLibre/OpenFreeMap vector tiles as WorldData: which features are roads,
 * which polygons are ground, and how the same building arriving from two tiles is
 * reduced to one. Fetching and decoding the tiles themselves is vectorTileSource.ts.
 */
import {
  getChunkKeys,
  getCorridorChunkKeys,
  lngLatToLocal,
  pointInRing,
  ringBounds,
  ringCentroid,
  smoothPolyline,
  withinLocalCorridor,
  withinLocalRadius,
} from '@/world/geo';
import { mergeWithPreview } from '@/world/previewWorld';
import { baseRoadKind, isRenderedWay, rampWidth } from '@/world/roads/roadStyle';
import type {
  LngLat,
  LocalPoint,
  WorldBuilding,
  WorldData,
  WorldDataCorridor,
  WorldDataProvider,
  WorldDataRadius,
  WorldPlaza,
  WorldRailway,
} from '@/world/types';
import { normalizeBuildingAppearance } from '@/world/normalizeAppearance';
import { dropOverlappingBuildings, dropOverlappingBuildingsJob } from '@/world/buildings/buildingDuplicates';
import { settleBuildingParts, settleBuildingPartsJob } from '@/world/buildings/buildingParts';
import { normalizeRoadStructure } from '@/world/roads/roadElevationProfile';
import { planPlaces, planPlacesJob } from '@/world/places/placeSites';
import { fetchTileFeatures, type MapLibreFeature } from './vectorTileSource';

export type { MapLibreFeature } from './vectorTileSource';

/**
 * Vector tiles carry a buffer of geometry past their own edge, so a building close to a
 * tile boundary is emitted *complete* by both neighboring tiles. Rendered naively that
 * building gets two identical, exactly coplanar sets of facades and one roof stacked on
 * another — doubled fragment cost, and every wall fighting its own copy for the same
 * depth values.
 *
 * Where both copies are complete they are identical — same vertex count, same height,
 * same position — which is what this key matches on.
 */
function footprintKey(rings: LocalPoint[][], height: number): string {
  const ring = rings[0] ?? [];
  const centroid = ringCentroid(ring);
  return [
    ring.length,
    height.toFixed(1),
    (Math.round(centroid.x * 2) / 2).toFixed(1),
    (Math.round(centroid.z * 2) / 2).toFixed(1),
  ].join(':');
}

/** How far apart two copies of one seam building's centroid can land. Clipping the ring
 * at the tile edge moves it by a metre or two; anything further apart is two buildings. */
const SEAM_COPY_RADIUS = 6;

/**
 * The other half of the seam problem: the owning tile clips the building at its edge
 * while the neighbor carries it whole, so the two rings differ in vertex count and their
 * centroids land a metre or two apart. `footprintKey` cannot see that, and the survivors
 * are near-coplanar walls fighting for the same depth values — a stipple of z-fighting
 * across facades near any tile seam.
 *
 * Proximity alone would risk merging real neighbors in a dense terrace, so this also
 * requires the source feature id and height to agree. Two tiles describing the same OSM
 * building agree on both; a terrace neighbor carries its own id.
 *
 * The copies must also come from *different* tiles. Within one tile a shared feature id
 * means the parts of a single MultiPolygon — a courtyard block, a building with a
 * detached wing — which are distinct geometry that must both render.
 */
function isSeamCopy(
  placed: PlacedBuilding,
  candidate: PlacedBuilding,
): boolean {
  if (placed.tile === candidate.tile) return false;
  if (placed.featureId !== candidate.featureId) return false;
  if (Math.abs(placed.height - candidate.height) > 0.5) return false;
  return Math.hypot(placed.centroid.x - candidate.centroid.x, placed.centroid.z - candidate.centroid.z)
    <= SEAM_COPY_RADIUS;
}

interface PlacedBuilding {
  tile: string;
  featureId: string;
  height: number;
  centroid: LocalPoint;
}

// Widened from OSM's nominal lane widths so driving reads comfortably at this game's
// scale — footpaths (not drivable) are left at their original narrow width.
// The major classes were once 12-18m, which next to 9m streets read as airfield aprons and
// painted a primary with two lanes each way. Tightened again on 2026-11-06 (they were
// motorway 13.6, trunk 11, primary 10, secondary 9, tertiary 8.5): a primary half again
// as wide as the street off it still read as a runway, and the classes now step up from
// the 8m street by under a metre each. A motorway or trunk way is one carriageway of a
// divided road, so 11.6m is three lanes on the highway paint's 3.75m spacing and 9m two:
// clear of an exact multiple, where the shader's count, floor(width / 3.75) of an
// interpolated width, would flip between two counts.
// A pier is a walkway, not a lane: at the default 6m it read as a street laid on the water.
// A track is a farm or forest road, one vehicle wide: at the 6m fallback it was a gravel
// avenue through every wood.
const widths: Record<string, number> = { motorway: 11.6, trunk: 9, primary: 8.8, secondary: 8.4, tertiary: 8.2, street: 8, service: 4.5, track: 3.5, path: 2, pier: 3 };

/**
 * Vector-tile layers decoded into `WorldData.parks`/`water`.
 *
 * `landcover` and `park` were being fetched by nobody and are where most of the ground
 * variety actually lives: `landcover` carries wood, grass, wetland, sand, farmland and
 * ice as distinct classes, and `park` carries protected areas. Without them everything
 * outside a mapped `landuse` polygon rendered as bare default ground, and the forests
 * that cover most of Nacka did not exist as far as the renderer was concerned.
 */
const AREA_LAYERS = new Set(['water', 'landuse', 'landcover', 'park']);

/**
 * OpenMapTiles class names that mean the same ground as an OSM tag the renderer already
 * knows, under a different word. Mapping them here keeps every source speaking one
 * vocabulary, so threeWorld's palette and vegetation.ts's species table only ever have
 * to know OSM's names.
 */
const AREA_KIND_ALIASES: Record<string, string> = {
  national_park: 'park',
  nature_reserve: 'wood',
  wood: 'wood',
  ice: 'ice',
};

/**
 * `park` layer classes that say what a place is protected as, and nothing of what covers
 * the ground in it. A protected area takes in whatever lies inside its boundary: the
 * "Canal Ring Area of Amsterdam" is the whole canal district, its quays, streets and
 * canals, and drawn as a park it laid a lawn over all of it. The ground under one is
 * drawn by the landuse and landcover inside it. None is near home: the shipped tiles'
 * protected ground is all nature reserves.
 */
const DESIGNATION_CLASSES = new Set(['protected_area']);

/**
 * OpenMapTiles `poi` classes that mean "a shop or a bar with a lit frontage", which is
 * what neonSigns.ts hangs a sign on. Deliberately the *retail and nightlife* end of the
 * POI table only: an office, a school or a bus stop is a POI too, and putting neon over
 * those turns a residential street into Times Square.
 */
const STOREFRONT_CLASSES = new Set([
  'shop', 'grocery', 'clothing_store', 'department_store', 'alcohol_shop', 'bakery',
  'books', 'butcher', 'florist', 'furniture', 'jewelry_store', 'optician', 'shoe',
  'bar', 'beer', 'nightclub', 'restaurant', 'fast_food', 'cafe', 'ice_cream',
  'cinema', 'theatre', 'pharmacy', 'hairdresser', 'marketplace', 'lodging',
]);

/** True if a POI feature is a storefront, by either of the two fields OpenMapTiles
 * splits its taxonomy across (`class` is the coarse group, `subclass` the OSM tag). */
export function isStorefrontPoi(props: Record<string, unknown>): boolean {
  return STOREFRONT_CLASSES.has(String(props.class ?? '').toLowerCase())
    || STOREFRONT_CLASSES.has(String(props.subclass ?? '').toLowerCase());
}

function areaKind(props: Record<string, unknown>, layer: string): string {
  const raw = String(props.class ?? props.type ?? props.subclass ?? layer).toLowerCase();
  return AREA_KIND_ALIASES[raw] ?? raw;
}

/** The OSM tag under an area's class (WorldArea.cover), where it says more than the class. */
function areaCover(props: Record<string, unknown>, kind: string): string | undefined {
  if (props.subclass === undefined || props.subclass === null) return undefined;
  const cover = String(props.subclass).toLowerCase();
  return cover && cover !== kind ? cover : undefined;
}

/** Fetches up to this many nearest tiles for the (much wider) terrain radius — raised
 * from a flat 16 so the bigger area actually gets covered, still bounded to keep a
 * streaming update's network cost reasonable. */
const MAX_TILE_FETCHES = 32;

/** A corridor is a thin ribbon rather than a disc, so it can afford more tiles than a
 * radial fetch before it costs the same — and it needs them, since a long route crosses
 * more tiles end to end than a stream update covers in every direction. */
const MAX_CORRIDOR_TILE_FETCHES = 48;

/** Zoom the world is built from. OpenFreeMap's planet tiles top out here, and it is the
 * first zoom that carries residential streets — the ones routes actually terminate on. */
const TILE_ZOOM = 14;

/** Tiles to fetch for one load: the route ribbon when the caller asked for a corridor,
 * otherwise the disc around `center`. */
function tileKeysFor(center: LngLat, radius: WorldDataRadius, corridor?: WorldDataCorridor) {
  if (corridor) {
    return getCorridorChunkKeys(corridor.from, corridor.to, corridor.padMeters, TILE_ZOOM)
      .slice(0, MAX_CORRIDOR_TILE_FETCHES);
  }
  return getChunkKeys(center, radius.terrain, TILE_ZOOM).slice(0, MAX_TILE_FETCHES);
}

type Position = [number, number];

/** A tile's own extent in degrees from its `z/x/y` id, or null for a feature with none. */
function tileBounds(tile: string): { z: number; x: number; y: number; west: number; east: number; north: number; south: number } | null {
  const match = /^(\d+)\/(\d+)\/(\d+)$/.exec(tile);
  if (!match) return null;
  const [z, x, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const scale = 2 ** z;
  const latitudeOf = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / scale))) * 180 / Math.PI;
  return { z, x, y, west: (x / scale) * 360 - 180, east: ((x + 1) / scale) * 360 - 180, north: latitudeOf(y), south: latitudeOf(y + 1) };
}

/**
 * The pieces of a way inside its own tile, on every side where the tile across that edge
 * was loaded too.
 *
 * Each tile carries its own copy of a way, clipped a buffer (~19.5m at z14) past its edge,
 * so every road crossing a seam was drawn twice for ~39m: two ribbons whose dashes restart
 * at different places, two railings on a bridge, each standing on the other's deck and so
 * taken by its junction test for a crossing (both of them, inner and outer, gone for the
 * length of the overlap), two rows of piers, and two decks fighting for one depth. Cut at
 * the edge itself, the two copies meet end to end there, a node like any other. A side
 * whose neighbour was not fetched keeps its buffer: there is no other copy to meet.
 */
function clipToOwnTile(line: readonly Position[], tile: string | undefined, loaded: ReadonlySet<string>): Position[][] {
  const bounds = tile ? tileBounds(tile) : null;
  if (!bounds || line.length < 2) return [line as Position[]];
  const { z, x, y } = bounds;
  const west = loaded.has(`${z}/${x - 1}/${y}`) ? bounds.west : -Infinity;
  const east = loaded.has(`${z}/${x + 1}/${y}`) ? bounds.east : Infinity;
  const north = loaded.has(`${z}/${x}/${y - 1}`) ? bounds.north : Infinity;
  const south = loaded.has(`${z}/${x}/${y + 1}`) ? bounds.south : -Infinity;
  if (west === -Infinity && east === Infinity && north === Infinity && south === -Infinity) return [line as Position[]];
  const pieces: Position[][] = [];
  let piece: Position[] = [];
  const close = () => {
    if (piece.length >= 2) pieces.push(piece);
    piece = [];
  };
  for (let index = 1; index < line.length; index += 1) {
    const [ax, ay] = line[index - 1];
    const [bx, by] = line[index];
    // Liang-Barsky: the part of the segment inside, as fractions of it.
    let from = 0;
    let to = 1;
    const dx = bx - ax;
    const dy = by - ay;
    const edges: Array<[number, number]> = [[-dx, ax - west], [dx, east - ax], [-dy, ay - south], [dy, north - ay]];
    let inside = true;
    for (const [p, q] of edges) {
      if (p === 0) {
        if (q < 0) inside = false;
        continue;
      }
      const t = q / p;
      if (p < 0) from = Math.max(from, t);
      else to = Math.min(to, t);
    }
    if (!inside || from > to) {
      close();
      continue;
    }
    const at = (t: number): Position => [ax + dx * t, ay + dy * t];
    if (from > 0 || !piece.length) {
      close();
      piece.push(from > 0 ? at(from) : line[index - 1]);
    }
    piece.push(to < 1 ? at(to) : line[index]);
    if (to < 1) close();
  }
  close();
  return pieces;
}

/**
 * A water polygon's ring cut at its own tile's edges, on every side where the tile across
 * that edge was loaded too, with which of its edges run along a cut (WorldArea.seams), or
 * null where nothing of it is left inside.
 *
 * Each tile carries its own copy of a polygon, up to ~39m past its edge. Water is drawn at
 * 0.9 opacity, so where two copies overlapped the sheet was a darker band, and each copy's
 * edge out in the other's water was a shore: 7m of shallows and a line of foam across open
 * water at every seam, over a bed that shelved to nothing under them. Cut at the edge
 * itself, the two copies meet there, along an edge that is a seam and not a shore.
 */
function clipRingToOwnTile(
  ring: readonly Position[],
  tile: string | undefined,
  loaded: ReadonlySet<string>,
): { ring: Position[]; cut: boolean[] } | null {
  const bounds = tile ? tileBounds(tile) : null;
  const open = { ring: ring as Position[], cut: ring.map(() => false) };
  if (!bounds || ring.length < 3) return open;
  const { z, x, y } = bounds;
  const sides: Array<{ inside: (point: Position) => boolean; cross: (a: Position, b: Position) => Position }> = [];
  const atLongitude = (lng: number) => (a: Position, b: Position): Position => [lng, a[1] + ((b[1] - a[1]) * (lng - a[0])) / (b[0] - a[0])];
  const atLatitude = (lat: number) => (a: Position, b: Position): Position => [a[0] + ((b[0] - a[0]) * (lat - a[1])) / (b[1] - a[1]), lat];
  if (loaded.has(`${z}/${x - 1}/${y}`)) sides.push({ inside: (p) => p[0] >= bounds.west, cross: atLongitude(bounds.west) });
  if (loaded.has(`${z}/${x + 1}/${y}`)) sides.push({ inside: (p) => p[0] <= bounds.east, cross: atLongitude(bounds.east) });
  if (loaded.has(`${z}/${x}/${y - 1}`)) sides.push({ inside: (p) => p[1] <= bounds.north, cross: atLatitude(bounds.north) });
  if (loaded.has(`${z}/${x}/${y + 1}`)) sides.push({ inside: (p) => p[1] >= bounds.south, cross: atLatitude(bounds.south) });
  if (!sides.length) return open;
  // Rings from the tiles repeat their first point as their last; cut without it, and closed
  // again after, as every consumer expects.
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  let points = closed ? ring.slice(0, -1) : ring.slice();
  /** Per vertex, whether the edge ending at it runs along a cut. */
  let ending = points.map(() => false);
  let clipped = false;
  for (const { inside, cross } of sides) {
    if (points.every(inside)) continue;
    clipped = true;
    // Sutherland-Hodgman against one side. Leaving the tile and coming back joins the two
    // crossings along the edge itself, so the edge into the point it comes back at is a cut.
    const next: Position[] = [];
    const nextEnding: boolean[] = [];
    for (let index = 0; index < points.length; index += 1) {
      const from = points[index];
      const to = points[(index + 1) % points.length];
      const along = ending[(index + 1) % points.length];
      if (inside(to)) {
        if (!inside(from)) {
          next.push(cross(from, to));
          nextEnding.push(true);
        }
        next.push(to);
        nextEnding.push(along);
      } else if (inside(from)) {
        next.push(cross(from, to));
        nextEnding.push(along);
      }
    }
    points = next;
    ending = nextEnding;
    if (points.length < 3) return null;
  }
  if (!clipped) return open;
  // Per edge starting at each vertex, and the closing repeat's zero-length edge no cut.
  const cut = points.map((_point, index) => ending[(index + 1) % points.length]);
  return { ring: [...points, points[0]], cut: [...cut, false] };
}

/** How far past an edge to look for more water (markInnerWaterEdges). Under any gap two
 * polygons of one stretch of water leave between them, over any pier or breakwater. */
const WATER_BEYOND_PROBE = 0.5;

/**
 * Edges of a water polygon with another polygon's water beyond them, marked as seams
 * (WorldArea.seams). The map splits one stretch of water into several polygons, along an
 * edge they share or overlapping each other, and each drew a shore along its own edges out
 * in the other's water: at Centralbron, a pale diagonal line across Strömmen. Beyond an
 * outer ring is outside it, beyond a hole is in the island, both found from the ring's own
 * winding; edges already cut at a tile seam are known. An edge is judged at its middle, so
 * one only partly over other water is whichever its middle is.
 */
function markInnerWaterEdges(water: WorldData['water']): void {
  const boxes = water.map((area) => ringBounds(area.rings[0] ?? []));
  const contains = (area: WorldData['water'][number], x: number, z: number) => {
    const point = { x, z };
    return pointInRing(point, area.rings[0]) && !area.rings.slice(1).some((hole) => pointInRing(point, hole));
  };
  water.forEach((area, areaIndex) => area.rings.forEach((ring, ringIndex) => {
    if (ring.length < 4) return;
    let twiceArea = 0;
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      twiceArea += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
    }
    // Which side of each edge the ring encloses: away from it is out of an outer ring's
    // water, and into a hole's island.
    const enclosing = twiceArea >= 0 ? 1 : -1;
    const away = ringIndex === 0 ? -enclosing : enclosing;
    for (let edge = 0; edge < ring.length - 1; edge += 1) {
      if (area.seams?.[ringIndex]?.[edge]) continue;
      const a = ring[edge];
      const b = ring[edge + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      // The left of a counter-clockwise ring's edge, in x/z, is what it encloses.
      const x = (a.x + b.x) / 2 - ((b.z - a.z) / length) * WATER_BEYOND_PROBE * away;
      const z = (a.z + b.z) / 2 + ((b.x - a.x) / length) * WATER_BEYOND_PROBE * away;
      const beyond = water.some((other, otherIndex) => {
        const box = boxes[otherIndex];
        return otherIndex !== areaIndex && x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
          && contains(other, x, z);
      });
      if (!beyond) continue;
      const seams = (area.seams ??= area.rings.map(() => undefined));
      (seams[ringIndex] ??= ring.map(() => false))[edge] = true;
    }
  }));
}


interface NormalizeAccumulator {
  railways: WorldRailway[];
  plazas: WorldPlaza[];
  /** Every tile the features came from, for clipToOwnTile. */
  tiles: ReadonlySet<string>;
  roads: WorldData['roads'];
  buildings: WorldData['buildings'];
  water: WorldData['water'];
  parks: WorldData['parks'];
  labels: WorldData['labels'];
  objects: WorldData['objects'];
  seen: Set<string>;
  footprints: Set<string>;
  /**
   * Buildings already placed, bucketed by source feature id.
   *
   * A flat array scanned with `.some(isSeamCopy)` is quadratic, and a real snapshot is
   * not small: Nacka's opening fetch normalizes 9 795 building polygons, so that scan was
   * ~48 million comparisons and about four seconds of main-thread work — most of the time
   * spent between the tiles landing and the geometry build starting. `isSeamCopy` already
   * requires the two copies to carry the *same* feature id, so bucketing on it drops the
   * scan to the handful of polygons that could possibly match without changing which
   * copies are recognised.
   */
  placedBuildings: Map<string, PlacedBuilding[]>;
}

function createAccumulator(features: readonly MapLibreFeature[]): NormalizeAccumulator {
  const tiles = new Set<string>();
  for (const feature of features) if (feature.tile) tiles.add(feature.tile);
  return {
    tiles,
    roads: [], buildings: [], water: [], parks: [], labels: [], objects: [], railways: [], plazas: [],
    seen: new Set(), footprints: new Set(), placedBuildings: new Map(),
  };
}

/** `buildings` are the accumulator's after settleBuildingParts, which leaves an outline to
 * the parts that draw it, and dropOverlappingBuildings, which runs after the per-feature
 * seam checks for the copies they cannot see: the same building under another tile's
 * feature id, or two polygons of one tile over the same ground. */
function finishAccumulator(
  acc: NormalizeAccumulator,
  buildings: WorldData['buildings'] = dropOverlappingBuildings(settleBuildingParts(acc.buildings)),
): Omit<WorldData, 'source'> {
  markInnerWaterEdges(acc.water);
  return {
    roads: acc.roads, buildings, water: acc.water, parks: acc.parks,
    labels: acc.labels.slice(0, 500), objects: acc.objects, railways: acc.railways,
    ...(acc.plazas.length ? { plazas: acc.plazas } : {}),
  };
}

/** OpenMapTiles' classes for track: `rail` for railways, `transit` for subway, light rail
 * and tram. */
const RAIL_CLASSES = new Set(['rail', 'transit']);

/** Subclasses of a `path` polygon that are a paved square: what a city's open spaces
 * between the streets are mapped as. Each was dropped, every polygon of the layer was,
 * and Medborgarplatsen, Stortorget and the square at Slussen were bare ground. */
const SQUARE_SUBCLASSES = new Set(['pedestrian', 'footway', 'path']);

/** Whether a line comes back to where it started: an outline drawn as a way. */
function isClosedLine(line: readonly Position[]): boolean {
  if (line.length < 4) return false;
  const [first, last] = [line[0], line[line.length - 1]];
  return Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9;
}

/** What a transportation polygon is as a plaza, or null for one this world does not lay:
 * a bridge's outline, a pier's (drawn from its way), one on a structure or a layer. */
function plazaKind(props: Record<string, unknown>): WorldPlaza['kind'] | null {
  if (String(props.class ?? '') !== 'path') return null;
  const { structure, layer } = normalizeRoadStructure(props);
  if (structure !== 'ground' || layer !== 0) return null;
  const subclass = String(props.subclass ?? '');
  if (subclass === 'platform') return 'platform';
  return SQUARE_SUBCLASSES.has(subclass) ? 'square' : null;
}

/** One feature's worth of the normalize work, shared by the plain (small, test-facing)
 * pass and the yielding one the real provider uses — see normalizeMapLibreFeaturesInSlices. */
function absorbFeature(acc: NormalizeAccumulator, feature: MapLibreFeature, index: number, origin: LngLat): void {
  const id = `maplibre:${feature.layer}:${feature.tile ?? ''}:${feature.id ?? index}`;
  if (acc.seen.has(id)) return;
  acc.seen.add(id);
  const props = feature.properties;
  if (feature.layer === 'transportation' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString') && isRenderedWay(String(props.class ?? props.type ?? 'street'), props)) {
    const kind = String(props.class ?? props.type ?? 'street');
    const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const { structure, layer } = normalizeRoadStructure(props);
    // Kept off two-way roads entirely rather than stored as 0: the field's absence is
    // what WorldRoad defines as two-way, and most roads are.
    const oneway = Number(props.oneway);
    // Paths have ramps too, the sloped ones up to a footbridge: a path is already a lane wide.
    // A way under construction is as wide as the class it is being built as.
    const sized = baseRoadKind(kind);
    const ramp = Number(props.ramp) === 1 && sized !== 'path';
    // Steps keep their class's kind, path, and say they are steps beside it.
    const steps = sized === 'path' && String(props.subclass ?? '') === 'steps';
    const pedestrian = sized === 'path' && String(props.subclass ?? '') === 'pedestrian';
    const platform = sized === 'path' && String(props.subclass ?? '') === 'platform';
    const width = ramp ? rampWidth(sized, widths[sized] ?? 6) : widths[sized] ?? 6;
    // A platform mapped as a closed line is the outline of one: read as the area it is.
    const outlines = platform && structure === 'ground' && layer === 0
      ? lines.filter((line) => isClosedLine(line))
      : [];
    outlines.forEach((line, lineIndex) => {
      const piece = clipRingToOwnTile(line as Position[], feature.tile, acc.tiles);
      if (piece) acc.plazas.push({ id: `${id}:ring:${lineIndex}`, kind: 'platform', rings: [piece.ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }))] });
    });
    lines.filter((line) => !outlines.includes(line)).forEach((line, lineIndex) => clipToOwnTile(line, feature.tile, acc.tiles).forEach((piece, pieceIndex) => acc.roads.push({
      // A way that leaves its tile and comes back is cut into pieces; the first keeps the
      // id it always had.
      id: pieceIndex ? `${id}:${lineIndex}:${pieceIndex}` : `${id}:${lineIndex}`,
      kind,
      width,
      points: smoothPolyline(piece.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }))),
      structure,
      layer,
      ...(oneway === 1 || oneway === -1 ? { oneway } : {}),
      ...(ramp ? { ramp } : {}),
      ...(steps ? { steps } : {}),
      ...(pedestrian ? { pedestrian } : {}),
      ...(platform ? { platform } : {}),
    })));
    if (typeof props.name === 'string' && lines[0]?.length) {
      const point = lines[0][Math.floor(lines[0].length / 2)];
      acc.labels.push({ id: `${id}:label`, text: props.name, category: 'Road', detail: kind, point: lngLatToLocal(origin, { lng: point[0], lat: point[1] }) });
    }
  } else if (feature.layer === 'transportation' && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    const kind = plazaKind(props);
    if (!kind) return;
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    polygons.forEach((polygon, polygonIndex) => {
      // Cut to its own tile, as water is: the copy in the next tile covers the rest, and the
      // paving is joined across the seam (roadSurface.ts), so the two meet with no overlap.
      const pieces = polygon.map((ring) => clipRingToOwnTile(ring as Position[], feature.tile, acc.tiles));
      if (!pieces[0]) return;
      const rings = pieces
        .filter((piece): piece is NonNullable<typeof piece> => piece !== null)
        .map((piece) => piece.ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat })));
      acc.plazas.push({ id: `${id}:${polygonIndex}`, kind, rings });
    });
  } else if (feature.layer === 'transportation' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString')
    && RAIL_CLASSES.has(String(props.class ?? ''))) {
    // A rail line is no road (isRenderedWay drops it), but it is track: kept apart, for the
    // rail layer to draw and a train to run on later.
    const kind = String(props.subclass ?? props.class);
    const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const { structure, layer } = normalizeRoadStructure(props);
    const service = typeof props.service === 'string' ? props.service : undefined;
    lines.forEach((line, lineIndex) => clipToOwnTile(line, feature.tile, acc.tiles).forEach((piece, pieceIndex) => acc.railways.push({
      id: pieceIndex ? `${id}:${lineIndex}:${pieceIndex}` : `${id}:${lineIndex}`,
      kind,
      points: smoothPolyline(piece.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }))),
      structure,
      layer,
      ...(service ? { service } : {}),
    })));
  } else if (feature.layer === 'building' && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const value = Number(props.height ?? props.render_height ?? 12);
    const height = Number.isFinite(value) ? Math.max(3, Math.min(value, 350)) : 12;
    const featureId = String(feature.id ?? index);
    polygons.forEach((polygon, polygonIndex) => {
      const rings = polygon.map((ring) => ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat })));
      // One building, one set of facades — see footprintKey and isSeamCopy.
      const key = footprintKey(rings, height);
      if (acc.footprints.has(key)) return;
      const candidate: PlacedBuilding = {
        tile: feature.tile ?? '',
        featureId,
        height,
        centroid: ringCentroid(rings[0] ?? []),
      };
      const sameFeature = acc.placedBuildings.get(featureId);
      if (sameFeature?.some((placed) => isSeamCopy(placed, candidate))) return;
      acc.footprints.add(key);
      if (sameFeature) sameFeature.push(candidate);
      else acc.placedBuildings.set(featureId, [candidate]);
      acc.buildings.push({
        id: `${id}:${polygonIndex}`,
        height,
        rings,
        properties: {
          ...props,
          type: String(props.type ?? props.class ?? 'residential').toLowerCase(),
          class: String(props.class ?? props.type ?? 'residential').toLowerCase(),
        },
        appearance: normalizeBuildingAppearance(props),
      });
    });
  } else if (AREA_LAYERS.has(feature.layer) && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    if (feature.layer === 'park' && DESIGNATION_CLASSES.has(String(props.class ?? '').toLowerCase())) return;
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    polygons.forEach((polygon, polygonIndex) => {
      const kind = areaKind(props, feature.layer);
      const toLocal = (ring: readonly Position[]) => ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }));
      if (feature.layer !== 'water') {
        const cover = areaCover(props, kind);
        acc.parks.push({ id: `${id}:${polygonIndex}`, kind, ...(cover ? { cover } : {}), rings: polygon.map(toLocal) });
        return;
      }
      // Landuse keeps its copies whole: the terrain takes the tallest polygon under a point,
      // so two overlapping copies of one park stand as one, where two cut ones would each
      // bank down to the seam between them.
      const pieces = polygon.map((ring) => clipRingToOwnTile(ring as Position[], feature.tile, acc.tiles));
      const outer = pieces[0];
      if (!outer) return;
      const kept = pieces.filter((piece): piece is NonNullable<typeof piece> => piece !== null);
      const area: WorldData['water'][number] = { id: `${id}:${polygonIndex}`, kind, rings: kept.map((piece) => toLocal(piece.ring)) };
      if (kept.some((piece) => piece.cut.includes(true))) area.seams = kept.map((piece) => (piece.cut.includes(true) ? piece.cut : undefined));
      acc.water.push(area);
    });
  } else if (feature.layer === 'poi' && feature.geometry.type === 'Point') {
    const point = lngLatToLocal(origin, { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] });
    if (props.entrance || props.door) acc.objects.push({ id, kind: 'entrance', point, properties: props });
    if (isStorefrontPoi(props)) acc.objects.push({ id: `${id}:storefront`, kind: 'storefront', point, properties: props });
    // A filling station, which the places are planned from (placeSites.ts). Not a charging
    // station, which OpenMapTiles files under the same class.
    if (String(props.subclass ?? '') === 'fuel') acc.objects.push({ id: `${id}:fuel`, kind: 'fuel', point, properties: props });
    if (typeof props.name === 'string') {
      acc.labels.push({ id, text: props.name, category: 'POI', detail: String(props.class ?? props.subclass ?? 'place'), point });
    }
  }
}

export function normalizeMapLibreFeatures(features: MapLibreFeature[], origin: LngLat): Omit<WorldData, 'source'> {
  const acc = createAccumulator(features);
  features.forEach((feature, index) => absorbFeature(acc, feature, index, origin));
  const finished = finishAccumulator(acc);
  const { places, buildings } = planPlaces(finished);
  return { ...finished, buildings, places };
}

/** How long a slice of normalizing may run before it hands the main thread back —
 * roughly the same order as buildScheduler's per-frame budget, since this runs ahead of
 * that stage in the same pipeline and the two together must still fit a frame. */
const NORMALIZE_SLICE_BUDGET_MS = 6;

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Same result as normalizeMapLibreFeatures, but for a fetch of up to 48 tiles' worth of
 * features rather than a unit test's handful. `forEach` over every one of them — the lng/
 * lat conversions, `smoothPolyline`, and the O(n) seam-copy scan per building — used to run
 * as a single uninterrupted block on the main thread between the tiles arriving and the
 * (already sliced) geometry build starting, which is what a driving stutter each time new
 * tiles streamed in actually was. Slicing this stage the same way buildScheduler slices
 * the next one removes it without changing what gets built.
 */
const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

export async function normalizeMapLibreFeaturesInSlices(
  features: MapLibreFeature[],
  origin: LngLat,
  signal: AbortSignal,
  now: () => number = defaultNow,
): Promise<Omit<WorldData, 'source'>> {
  const acc = createAccumulator(features);
  let deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
  for (let index = 0; index < features.length; index += 1) {
    absorbFeature(acc, features[index], index, origin);
    if (now() < deadline) continue;
    await yieldToBrowser();
    // A load superseded while parked at a yield point should stop here rather than
    // build a WorldData nobody will ever render — the same contract fetchTileFeatures
    // already gives its own callers.
    if (signal.aborted) throw signal.reason;
    deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
  }
  const job = (function* () {
    return yield* dropOverlappingBuildingsJob(yield* settleBuildingPartsJob(acc.buildings));
  })();
  let step = job.next();
  while (!step.done) {
    if (now() >= deadline) {
      await yieldToBrowser();
      if (signal.aborted) throw signal.reason;
      deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
    }
    step = job.next();
  }
  const finished = finishAccumulator(acc, step.value);
  // The places are planned on the whole snapshot's buildings, before they are clipped to the
  // building radius: a station's shop is looked for round its POI wherever that is.
  const plan = planPlacesJob(finished);
  let planned = plan.next();
  while (!planned.done) {
    if (now() >= deadline) {
      await yieldToBrowser();
      if (signal.aborted) throw signal.reason;
      deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
    }
    planned = plan.next();
  }
  return { ...finished, buildings: planned.value.buildings, places: planned.value.places };
}

interface BuildingClipArea {
  /** Always required as the radius fallback, even when `corridor` is set — see
   * withinLocalRadius/withinLocalCorridor. */
  center: LocalPoint;
  corridor: { from: LocalPoint; to: LocalPoint } | null;
  /** `radius.buildings` is what keeps a routing-only corridor fetch cheap: a route only
   * needs roads, so that caller asks for a nominal radius here and everything else is
   * dropped rather than carried into a WorldData nobody renders. A corridor meant to be
   * rendered (a bus's own route) asks for a real one instead. */
  radiusMeters: number;
}

/** Clips a fetch's buildings down to the area a caller actually asked to render: a disc
 * around `center`, or — when `corridor` is given — the ribbon along it instead. Tiles
 * bundle every layer together, so this is the only point a provider can apply the
 * tighter building-specific area a wider roads/terrain fetch already covers. */
export function clipBuildingsToArea(buildings: WorldBuilding[], area: BuildingClipArea): WorldBuilding[] {
  return buildings.filter((building) => {
    const centroid = ringCentroid(building.rings[0] ?? []);
    return area.corridor
      ? withinLocalCorridor(centroid, area.corridor.from, area.corridor.to, area.radiusMeters)
      : withinLocalRadius(centroid, area.center, area.radiusMeters);
  });
}

export function createMapLibreProvider(): WorldDataProvider {
  return {
    source: 'maplibre',
    async load(center, radius, signal, origin = center, corridor, priority = corridor ? 'background' : 'foreground'): Promise<WorldData> {
      // Tiles bundle every layer together, so there's no way to poll roads/terrain and
      // buildings from separate areas at the fetch level — fetch the wider terrain area
      // once, then clip buildings back down to their own tighter radius below.
      //
      // A corridor defaults to background work: it usually plans a route, while a radial
      // load is the world the player is sitting and waiting for. Letting the two compete
      // evenly for connections is what made the opening world take three times as long to
      // arrive as it needed to. A caller streaming a corridor onto the screen itself (the
      // bus's own route, a leg ahead) passes `priority: 'foreground'` to opt back in.
      const features = await fetchTileFeatures(
        tileKeysFor(center, radius, corridor),
        signal,
        priority,
      );
      const normalized = await normalizeMapLibreFeaturesInSlices(features, origin, signal);
      const centerLocal = lngLatToLocal(origin, center);
      const corridorLocal = corridor
        ? { from: lngLatToLocal(origin, corridor.from), to: lngLatToLocal(origin, corridor.to) }
        : null;
      const buildings = clipBuildingsToArea(normalized.buildings, {
        center: centerLocal,
        corridor: corridorLocal,
        radiusMeters: radius.buildings,
      });
      // A place goes with the building it is drawn in place of.
      const kept = new Set(buildings.flatMap((building) => (building.place ? [building.id] : [])));
      return mergeWithPreview('maplibre', {
        ...normalized,
        buildings,
        places: normalized.places?.filter((place) => kept.has(place.buildingId)),
      });
    },
  };
}
