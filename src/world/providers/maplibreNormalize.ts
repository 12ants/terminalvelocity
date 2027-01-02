/**
 * Pure normalization from decoded MapLibre/OpenFreeMap vector-tile features into
 * WorldData. Split out of maplibreProvider.ts so the decode Web Worker can run
 * normalization off the main thread without pulling in fetch/cache/worker-client code.
 */
import {
  lngLatToLocal,
  pointInFootprint,
  pointInRing,
  ringBounds,
  ringCentroid,
  smoothPolyline,
  withinLocalCorridor,
  withinLocalRadius,
} from '@/world/geo';
import { baseRoadKind, getRoadFamily, isRenderedWay, rampWidth } from '@/world/roads/roadStyle';
import type {
  LngLat,
  LocalPoint,
  WaterwayKind,
  WorldBuilding,
  WorldData,
  WorldHeightTag,
  WorldLabel,
  WorldPlaza,
  WorldRailway,
  WorldWaterway,
} from '@/world/types';
import { normalizeBuildingAppearance } from '@/world/normalizeAppearance';
import { withoutHousesUnderStreets } from '@/world/roads/townBridges';
import { regionAt, type Region } from '@/world/region';
import { isPyramidPoi, shapePyramids } from '@/world/buildings/pyramids';
import { guessHeights } from '@/world/buildings/guessedHeights';
import { dropOverlappingBuildings, dropOverlappingBuildingsJob } from '@/world/buildings/buildingDuplicates';
import { settleBuildingParts, settleBuildingPartsJob } from '@/world/buildings/buildingParts';
import { normalizeRoadStructure } from '@/world/roads/roadElevationProfile';
import { roundRoadBendsJob } from '@/world/roads/roadCurves';
import { planPlaces, planPlacesJob } from '@/world/places/placeSites';
import { unionToPolygonsExact } from '@/world/roads/polygonOps';
import type { MapLibreFeature } from './vectorTileDecoder';

function footprintKey(rings: LocalPoint[][], height: number, minHeight = 0): string {
  const ring = rings[0] ?? [];
  const centroid = ringCentroid(ring);
  return [
    ring.length,
    height.toFixed(1),
    minHeight.toFixed(1),
    (Math.round(centroid.x * 2) / 2).toFixed(1),
    (Math.round(centroid.z * 2) / 2).toFixed(1),
  ].join(':');
}

const SEAM_COPY_RADIUS = 6;

interface PlacedBuilding {
  tile: string;
  featureId: string;
  height: number;
  minHeight: number;
  centroid: LocalPoint;
}

function isSeamCopy(
  placed: PlacedBuilding,
  candidate: PlacedBuilding,
): boolean {
  if (placed.tile === candidate.tile) return false;
  if (placed.featureId !== candidate.featureId) return false;
  if (Math.abs(placed.height - candidate.height) > 0.5) return false;
  if (Math.abs(placed.minHeight - candidate.minHeight) > 0.5) return false;
  return Math.hypot(placed.centroid.x - candidate.centroid.x, placed.centroid.z - candidate.centroid.z)
    <= SEAM_COPY_RADIUS;
}

const widths: Record<string, number> = {
  motorway: 11.6, trunk: 9, primary: 8.8, secondary: 8.4, tertiary: 8.2,
  street: 8, service: 4.5, track: 3.5, path: 2, pier: 3,
};

const WATERWAY_WIDTHS: Readonly<Record<WaterwayKind, number>> = {
  river: 10,
  canal: 7,
  stream: 2.8,
  ditch: 1.6,
  drain: 1.4,
};

const AREA_LAYERS = new Set(['water', 'landuse', 'landcover', 'park']);

const AREA_KIND_ALIASES: Record<string, string> = {
  national_park: 'park',
  nature_reserve: 'wood',
  wood: 'wood',
  ice: 'ice',
};

const DESIGNATION_CLASSES = new Set(['protected_area']);

const STOREFRONT_CLASSES = new Set([
  'shop', 'grocery', 'clothing_store', 'department_store', 'alcohol_shop', 'bakery',
  'books', 'butcher', 'florist', 'furniture', 'jewelry_store', 'optician', 'shoe',
  'bar', 'beer', 'nightclub', 'restaurant', 'fast_food', 'cafe', 'ice_cream',
  'cinema', 'theatre', 'pharmacy', 'hairdresser', 'marketplace', 'lodging',
]);

/** Outdoor OpenMapTiles POI classes/subclasses mapped into WorldData.objects for 3D props,
 * sports pitch inference, parked cars, and landmark roof inference. */
const OUTDOOR_POI_KINDS = new Set([
  'bollard', 'cycle_barrier', 'gate', 'lift_gate',
  'bicycle_parking', 'bicycle_rental', 'waste_basket', 'recycling',
  'drinking_water', 'fountain', 'bench', 'information', 'post_box',
  'charging_station', 'picnic_site', 'bbq', 'shelter',
  'monument', 'artwork', 'statue', 'sculpture',
  'playground', 'pitch', 'tennis', 'basketball', 'ice_rink', 'swimming_pool', 'table_tennis',
  'place_of_worship', 'parking',
]);

export function isStorefrontPoi(props: Record<string, unknown>): boolean {
  return STOREFRONT_CLASSES.has(String(props.class ?? '').toLowerCase())
    || STOREFRONT_CLASSES.has(String(props.subclass ?? '').toLowerCase());
}

/** Resolves an outdoor POI's canonical WorldObject kind, or null for indoor/unmapped POIs. */
export function resolveOutdoorPoiKind(props: Record<string, unknown>): string | null {
  if (Number(props.indoor) === 1 || props.indoor === true || String(props.indoor ?? '').toLowerCase() === 'yes') {
    return null;
  }
  const layer = Number(props.layer);
  if (Number.isFinite(layer) && layer < 0) return null;
  const sub = String(props.subclass ?? '').toLowerCase();
  const cls = String(props.class ?? '').toLowerCase();
  if (sub && OUTDOOR_POI_KINDS.has(sub)) return sub;
  if (cls && OUTDOOR_POI_KINDS.has(cls)) {
    // Avoid mapping post_office or underground parking via coarse class.
    if (cls === 'parking' && sub && sub !== 'parking' && sub !== 'surface') return null;
    return cls;
  }
  return null;
}

function areaKind(props: Record<string, unknown>, layer: string): string {
  const raw = String(props.class ?? props.type ?? props.subclass ?? layer).toLowerCase();
  return AREA_KIND_ALIASES[raw] ?? raw;
}

function areaCover(props: Record<string, unknown>, kind: string): string | undefined {
  if (props.subclass === undefined || props.subclass === null) return undefined;
  const cover = String(props.subclass).toLowerCase();
  return cover && cover !== kind ? cover : undefined;
}

function waterwayKind(props: Record<string, unknown>): WaterwayKind {
  const raw = String(props.class ?? props.subclass ?? 'stream').toLowerCase();
  if (raw === 'river' || raw === 'canal' || raw === 'stream' || raw === 'ditch' || raw === 'drain') {
    return raw;
  }
  return 'stream';
}

type Position = [number, number];

function tileBounds(tile: string): { z: number; x: number; y: number; west: number; east: number; north: number; south: number } | null {
  const match = /^(\d+)\/(\d+)\/(\d+)$/.exec(tile);
  if (!match) return null;
  const [z, x, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const scale = 2 ** z;
  const latitudeOf = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / scale))) * 180 / Math.PI;
  return { z, x, y, west: (x / scale) * 360 - 180, east: ((x + 1) / scale) * 360 - 180, north: latitudeOf(y), south: latitudeOf(y + 1) };
}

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
  const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1];
  let points = closed ? ring.slice(0, -1) : ring.slice();
  let ending = points.map(() => false);
  let clipped = false;
  for (const { inside, cross } of sides) {
    if (points.every(inside)) continue;
    clipped = true;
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
  const cut = points.map((_point, index) => ending[(index + 1) % points.length]);
  return { ring: [...points, points[0]], cut: [...cut, false] };
}

/** A tile's own border counts as reached this far short of it: 1e-7 degrees is a centimetre. */
const TILE_BORDER_SLACK = 1e-7;

/**
 * Flags the edges of a water ring that run along its own tile's border, or outside it in the
 * tile's buffer. Where the neighbour is loaded clipRingToOwnTile has cut and flagged them
 * already; where it is not, the sea ends in a straight line at the edge of what is loaded,
 * and the foam of a shore was drawn along it. Not for landuse, for which a flagged ring
 * means that its tile was cut.
 */
function flagTileBorder(piece: { ring: Position[]; cut: boolean[] }, tile: string | undefined): void {
  const bounds = tile ? tileBounds(tile) : null;
  if (!bounds) return;
  const { ring, cut } = piece;
  const beyond: Array<(point: Position) => boolean> = [
    (p) => p[0] <= bounds.west + TILE_BORDER_SLACK,
    (p) => p[0] >= bounds.east - TILE_BORDER_SLACK,
    (p) => p[1] <= bounds.south + TILE_BORDER_SLACK,
    (p) => p[1] >= bounds.north - TILE_BORDER_SLACK,
  ];
  for (let edge = 0; edge < ring.length - 1; edge += 1) {
    if (!cut[edge] && beyond.some((past) => past(ring[edge]) && past(ring[edge + 1]))) cut[edge] = true;
  }
}

const WATER_BEYOND_PROBE = 0.5;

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
    const enclosing = twiceArea >= 0 ? 1 : -1;
    const away = ringIndex === 0 ? -enclosing : enclosing;
    for (let edge = 0; edge < ring.length - 1; edge += 1) {
      if (area.seams?.[ringIndex]?.[edge]) continue;
      const a = ring[edge];
      const b = ring[edge + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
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

/** What a building's height is held to, metres: over Burj Khalifa, and under a height typed in
 * centimetres. */
const TALLEST_BUILDING = 850;

/**
 * OpenMapTiles omits `building=church` from the `building` layer, carrying it only as a
 * `place_of_worship` point in `poi`. Tagging the containing footprint lets roofShape.ts
 * give churches pyramidal spires without needing a second spatial query during rendering.
 */
function annotateWorshipBuildings(buildings: WorldBuilding[], objects: WorldData['objects']): void {
  const worshipPois = objects.filter((object) => object.kind === 'place_of_worship');
  if (!worshipPois.length || !buildings.length) return;
  const boxes = buildings.map((building) => ringBounds(building.rings[0] ?? []));
  for (const poi of worshipPois) {
    const { x, z } = poi.point;
    for (let index = 0; index < buildings.length; index += 1) {
      const box = boxes[index];
      if (x < box.minX || x > box.maxX || z < box.minZ || z > box.maxZ) continue;
      const building = buildings[index];
      if (!pointInFootprint(poi.point, building.rings)) continue;
      const current = String(building.properties.building ?? building.properties.type ?? '').toLowerCase();
      if (!/church|chapel|cathedral|place_of_worship/.test(current)) {
        building.properties = { ...building.properties, building: 'church' };
      }
      break;
    }
  }
}

/** A track within this of the middle of a platform, or of one of its sides, is the one its
 * trains stop on, metres. */
const PLATFORM_TRACK = 10;
/** A platform with no track by it and longer than this is a train's all the same, and its
 * track is not on the ground: the tunnelbana's are 145 m, and no bus stop's comes near. */
const LONGEST_BUS_PLATFORM = 90;
/** Metres of a street's centreline inside a platform that make it one under the street: more
 * than the corner a bus bay's lane clips. */
const STREET_THROUGH = 3;

function distanceToWay(point: LocalPoint, from: LocalPoint, to: LocalPoint): number {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.z - from.z) * dz) / lengthSq)) : 0;
  return Math.hypot(from.x + dx * t - point.x, from.z + dz * t - point.z);
}

/**
 * `plazas` without the platforms that no track above ground runs by and that are as long as a train, or
 * that a street at street level runs through: they are under the ground. The tiles leave the
 * layer off most of the tunnelbana's, so nothing else says so, and each was laid as a strip
 * of paving down the middle of the street over its station: 145 m of Sveavägen, and 150 m
 * across the motorway in Nacka, where the station is still being built.
 * One with a track is where the track is, on a bridge over the road or beside it.
 */
function platformsAtStreetLevel(
  plazas: readonly WorldPlaza[],
  roads: WorldData['roads'],
  railways: readonly WorldRailway[],
): WorldPlaza[] {
  // Not a service way: a bus station's lanes are drawn through the ends of its platforms.
  const streets = roads.filter((road) => road.structure === 'ground' && !road.layer
    && getRoadFamily(road.kind) !== 'path' && baseRoadKind(road.kind) !== 'service');
  // A track in a tunnel says the same of its platform as no track at all.
  const above = railways.filter((track) => track.structure !== 'tunnel');
  return plazas.filter((plaza) => {
    if (plaza.kind !== 'platform' || !plaza.rings[0]) return true;
    const ring = plaza.rings[0];
    const box = ringBounds(ring);
    /** Whether any piece of the way passes the test, of those within `reach` of the platform. */
    const anyPiece = (points: readonly LocalPoint[], reach: number, test: (from: LocalPoint, to: LocalPoint) => boolean) =>
      points.some((to, index) => {
        if (index === 0) return false;
        const from = points[index - 1];
        return Math.max(from.x, to.x) >= box.minX - reach && Math.min(from.x, to.x) <= box.maxX + reach
          && Math.max(from.z, to.z) >= box.minZ - reach && Math.min(from.z, to.z) <= box.maxZ + reach && test(from, to);
      });
    const middles = [
      { x: (box.minX + box.maxX) / 2, z: (box.minZ + box.maxZ) / 2 },
      ...ring.map((from, index) => {
        const to = ring[(index + 1) % ring.length];
        return { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
      }),
    ];
    if (above.some(({ points }) => anyPiece(points, PLATFORM_TRACK, (from, to) =>
      middles.some((middle) => distanceToWay(middle, from, to) <= PLATFORM_TRACK)))) return true;
    if (Math.hypot(box.maxX - box.minX, box.maxZ - box.minZ) > LONGEST_BUS_PLATFORM) return false;
    return !streets.some(({ points }) => {
      let within = 0;
      return anyPiece(points, 0, (from, to) => {
        const length = Math.hypot(to.x - from.x, to.z - from.z);
        const steps = Math.ceil(length);
        for (let step = 0; step < steps; step += 1) {
          const t = (step + 0.5) / steps;
          if (pointInRing({ x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t }, ring)) within += length / steps;
        }
        return within >= STREET_THROUGH;
      });
    });
  });
}

/** A landuse polygon as its tile carries it, and cut to that tile: null where the cut left
 * nothing, `undefined` where there was nothing to cut. */
interface LanduseCopy {
  area: WorldData['parks'][number];
  cut: LocalPoint[][] | null | undefined;
}

interface NormalizeAccumulator {
  railways: WorldRailway[];
  waterways: WorldWaterway[];
  plazas: WorldPlaza[];
  tiles: ReadonlySet<string>;
  roads: WorldData['roads'];
  buildings: WorldData['buildings'];
  water: WorldData['water'];
  parks: WorldData['parks'];
  labels: WorldData['labels'];
  names: WorldLabel[];
  districts: WorldLabel[];
  objects: WorldData['objects'];
  heights: WorldHeightTag[];
  seen: Set<string>;
  seenPois: Set<string>;
  /** Where a sight with pyramid in its name stands (buildings/pyramids.ts). */
  pyramids: LocalPoint[];
  footprints: Set<string>;
  placedBuildings: Map<string, PlacedBuilding[]>;
  /** Each landuse feature's copies, one a tile it is in, by the feature: joined once every
   * tile is in (joinLandusePiecesJob). */
  landusePieces: Map<string, { tiles: Set<string>; copies: LanduseCopy[] }>;
}

function createAccumulator(features: readonly MapLibreFeature[]): NormalizeAccumulator {
  const tiles = new Set<string>();
  for (const feature of features) if (feature.tile) tiles.add(feature.tile);
  return {
    tiles,
    roads: [], buildings: [], water: [], waterways: [], parks: [], labels: [], names: [], districts: [], objects: [], railways: [], plazas: [], heights: [],
    seen: new Set(), seenPois: new Set(), pyramids: [], footprints: new Set(), placedBuildings: new Map(),
    landusePieces: new Map(),
  };
}

/**
 * The tile buffers taken out of the landuse: where two tiles each carry a copy of a polygon,
 * the copies lay flush over each other for the width of the buffer, in one level of the
 * landuse order, and flickered for the whole strip.
 *
 * Copies of one feature are joined into one polygon (or as many as are apart), whole: the
 * tiles simplify their copies apart, and cut at the seam first, the border stepped a few
 * metres sideways at every seam. Joined, the whole also takes one colour and one pattern
 * frame, where separate pieces each took their own and the seam ran ruler-straight through
 * the wood. A feature only one tile carries is cut to that tile, as water is: the tiles
 * merge landuse of one class into polygons of their own with ids of their own, so the copy
 * of a residential district the next tile carries is another feature, and found by nothing.
 * A feature at a time, so a caller can slice it.
 */
function* joinLandusePiecesJob(acc: NormalizeAccumulator): Generator<void, void, void> {
  const replaced = new Map<WorldData['parks'][number], WorldData['parks']>();
  for (const { tiles, copies } of acc.landusePieces.values()) {
    if (tiles.size < 2) {
      for (const { area, cut } of copies) {
        if (cut === null) replaced.set(area, []);
        else if (cut) replaced.set(area, [{ ...area, rings: cut }]);
      }
      continue;
    }
    const pieces = copies.map(({ area }) => area);
    const joined = unionToPolygonsExact(pieces.map((piece) => ({ outer: piece.rings[0], holes: piece.rings.slice(1) })));
    const [first] = pieces;
    const close = (ring: LocalPoint[]) => [...ring, ring[0]];
    replaced.set(first, joined.map((polygon, index) => ({
      ...first,
      id: index === 0 ? first.id : `${first.id}~${index}`,
      rings: [close(polygon.outer), ...polygon.holes.map(close)],
    })));
    for (const piece of pieces.slice(1)) replaced.set(piece, []);
    yield;
  }
  if (!replaced.size) return;
  acc.parks = acc.parks.flatMap((park) => replaced.get(park) ?? [park]);
}

function finishAccumulator(
  acc: NormalizeAccumulator,
  region: Region,
  whole: WorldData['buildings'] = dropOverlappingBuildings(settleBuildingParts(acc.buildings), region),
): Omit<WorldData, 'source'> {
  const buildings = shapePyramids(withoutHousesUnderStreets(whole, acc.roads), acc.pyramids);
  markInnerWaterEdges(acc.water);
  annotateWorshipBuildings(buildings, acc.objects);
  // Railway station labels drive train stops and timetables: keep every mapped station
  // even in dense city-centre snapshots whose POIs exceed the 500-label cap.
  let labels = acc.labels;
  if (labels.length > 500) {
    const stations: typeof labels = [];
    const others: typeof labels = [];
    for (const label of labels) {
      if (label.category === 'POI' && label.detail === 'railway') stations.push(label);
      else others.push(label);
    }
    labels = stations.length >= 500
      ? stations
      : [...stations, ...others.slice(0, 500 - stations.length)];
  }
  const plazas = platformsAtStreetLevel(acc.plazas, acc.roads, acc.railways);
  return {
    roads: acc.roads, buildings, water: acc.water, parks: acc.parks,
    labels, objects: acc.objects, railways: acc.railways,
    ...(acc.names.length ? { names: acc.names } : {}),
    ...(acc.districts.length ? { districts: acc.districts } : {}),
    ...(acc.waterways.length ? { waterways: acc.waterways } : {}),
    ...(plazas.length ? { plazas } : {}),
    ...(acc.heights.length ? { heights: acc.heights } : {}),
  };
}

const RAIL_CLASSES = new Set(['rail', 'transit']);
const SQUARE_SUBCLASSES = new Set(['pedestrian', 'footway', 'path']);

function isClosedLine(line: readonly Position[]): boolean {
  if (line.length < 4) return false;
  const [first, last] = [line[0], line[line.length - 1]];
  return Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9;
}

function plazaKind(props: Record<string, unknown>): WorldPlaza['kind'] | null {
  if (String(props.class ?? '') !== 'path') return null;
  const { structure, layer } = normalizeRoadStructure(props);
  if (structure !== 'ground') return null;
  const subclass = String(props.subclass ?? '');
  if (subclass === 'platform') return layer === 0 ? 'platform' : null;
  // One a layer up is a square over a car park or a street in a tunnel (Globen's, Norra
  // Stationsgatan's). There is no deck under it here, so what the player stands on is the
  // ground, and left out it was a block of bare ground between the buildings.
  return SQUARE_SUBCLASSES.has(subclass) && (layer === 0 || layer === 1) ? 'square' : null;
}

/** Named things that are not in a building, so no name for one. */
const UNHOUSED_POI_CLASSES = new Set(['bus', 'parking', 'entrance', 'atm', 'toilets', 'recycling', 'information', 'park', 'playground', 'dog_park']);
/** Names in the streets' layer that are no street's. */
const UNPAVED_NAME_CLASSES = new Set(['ferry', 'rail', 'transit', 'aerialway']);
/** Metres between two of a street's names. A way is cut in pieces wherever a tag of it
 * changes, some of them a block long, and each has to find one near. */
const STREET_NAME_SPACING = 80;

function streetNameLabels(id: string, text: string, lines: readonly Position[][], origin: LngLat): WorldLabel[] {
  const labels: WorldLabel[] = [];
  for (const line of lines) {
    const points = line.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }));
    const lengths = points.slice(1).map((point, index) => Math.hypot(point.x - points[index].x, point.z - points[index].z));
    const total = lengths.reduce((sum, length) => sum + length, 0);
    if (!total) continue;
    const count = Math.max(1, Math.round(total / STREET_NAME_SPACING));
    let segment = 0;
    let before = 0;
    for (let index = 0; index < count; index += 1) {
      const at = total * (index + 0.5) / count;
      while (segment < lengths.length - 1 && before + lengths[segment] < at) before += lengths[segment++];
      const from = points[segment];
      const along = { x: (points[segment + 1].x - from.x) / (lengths[segment] || 1), z: (points[segment + 1].z - from.z) / (lengths[segment] || 1) };
      labels.push({
        id: `${id}:${labels.length}`, text, category: 'Road', along,
        point: { x: from.x + along.x * (at - before), z: from.z + along.z * (at - before) },
      });
    }
  }
  return labels;
}

function absorbFeature(acc: NormalizeAccumulator, feature: MapLibreFeature, index: number, origin: LngLat): void {
  const id = `maplibre:${feature.layer}:${feature.tile ?? ''}:${feature.id ?? index}`;
  if (acc.seen.has(id)) return;
  acc.seen.add(id);
  const props = feature.properties;
  if (feature.layer === 'transportation' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString') && isRenderedWay(String(props.class ?? props.type ?? 'street'), props)) {
    const kind = String(props.class ?? props.type ?? 'street');
    const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const { structure, layer } = normalizeRoadStructure(props);
    const oneway = Number(props.oneway);
    const sized = baseRoadKind(kind);
    const ramp = Number(props.ramp) === 1 && sized !== 'path';
    const steps = sized === 'path' && String(props.subclass ?? '') === 'steps';
    const pedestrian = sized === 'path' && String(props.subclass ?? '') === 'pedestrian';
    const platform = sized === 'path' && String(props.subclass ?? '') === 'platform';
    const rawSurface = typeof props.surface === 'string' ? props.surface.trim().toLowerCase() : '';
    const surface = rawSurface || undefined;
    const width = ramp ? rampWidth(sized, widths[sized] ?? 6) : widths[sized] ?? 6;
    const outlines = platform && structure === 'ground' && layer === 0
      ? lines.filter((line) => isClosedLine(line))
      : [];
    outlines.forEach((line, lineIndex) => {
      const piece = clipRingToOwnTile(line as Position[], feature.tile, acc.tiles);
      if (piece) acc.plazas.push({ id: `${id}:ring:${lineIndex}`, kind: 'platform', rings: [piece.ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }))] });
    });
    lines.filter((line) => !outlines.includes(line)).forEach((line, lineIndex) => clipToOwnTile(line, feature.tile, acc.tiles).forEach((piece, pieceIndex) => acc.roads.push({
      id: pieceIndex ? `${id}:${lineIndex}:${pieceIndex}` : `${id}:${lineIndex}`,
      kind,
      width,
      // As the map has them: rounded once every tile is in (roundRoadBendsJob).
      points: piece.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat })),
      structure,
      layer,
      ...(oneway === 1 || oneway === -1 ? { oneway } : {}),
      ...(ramp ? { ramp } : {}),
      ...(steps ? { steps } : {}),
      ...(pedestrian ? { pedestrian } : {}),
      ...(platform ? { platform } : {}),
      ...(surface ? { surface } : {}),
    })));
    if (typeof props.name === 'string' && lines[0]?.length) {
      const point = lines[0][Math.floor(lines[0].length / 2)];
      acc.labels.push({ id: `${id}:label`, text: props.name, category: 'Road', detail: kind, point: lngLatToLocal(origin, { lng: point[0], lat: point[1] }) });
    }
  } else if (feature.layer === 'transportation_name' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString')) {
    if (typeof props.name === 'string' && !UNPAVED_NAME_CLASSES.has(String(props.class ?? ''))) {
      acc.names.push(...streetNameLabels(id, props.name, feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates, origin));
    }
  } else if (feature.layer === 'transportation' && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    const kind = plazaKind(props);
    if (!kind) return;
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    polygons.forEach((polygon, polygonIndex) => {
      const pieces = polygon.map((ring) => clipRingToOwnTile(ring as Position[], feature.tile, acc.tiles));
      if (!pieces[0]) return;
      const rings = pieces
        .filter((piece): piece is NonNullable<typeof piece> => piece !== null)
        .map((piece) => piece.ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat })));
      acc.plazas.push({ id: `${id}:${polygonIndex}`, kind, rings });
    });
  } else if (feature.layer === 'transportation' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString')
    && RAIL_CLASSES.has(String(props.class ?? ''))) {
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
  } else if (feature.layer === 'waterway' && (feature.geometry.type === 'LineString' || feature.geometry.type === 'MultiLineString')) {
    // Skip underground culverts/tunnels so they do not paint water strips across dry terrain.
    if (String(props.brunnel ?? '').toLowerCase() === 'tunnel') return;
    const kind = waterwayKind(props);
    const width = WATERWAY_WIDTHS[kind];
    const intermittent = Number(props.intermittent) === 1 || props.intermittent === true;
    const lines = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    lines.forEach((line, lineIndex) => clipToOwnTile(line, feature.tile, acc.tiles).forEach((piece, pieceIndex) => acc.waterways.push({
      id: pieceIndex ? `${id}:${lineIndex}:${pieceIndex}` : `${id}:${lineIndex}`,
      kind,
      width,
      points: smoothPolyline(piece.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat }))),
      ...(intermittent ? { intermittent: true } : {}),
    })));
  } else if (feature.layer === 'building' && (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon')) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    const value = Number(props.height ?? props.render_height ?? 12);
    const height = Number.isFinite(value) ? Math.max(3, Math.min(value, TALLEST_BUILDING)) : 12;
    const rawMinHeight = Number(props.min_height ?? props.render_min_height);
    const minHeight = Number.isFinite(rawMinHeight) && rawMinHeight > 0 && rawMinHeight < height - 0.5
      ? rawMinHeight
      : undefined;
    const featureId = String(feature.id ?? index);
    polygons.forEach((polygon, polygonIndex) => {
      const rings = polygon.map((ring) => ring.map(([lng, lat]) => lngLatToLocal(origin, { lng, lat })));
      const key = footprintKey(rings, height, minHeight ?? 0);
      if (acc.footprints.has(key)) return;
      const candidate: PlacedBuilding = {
        tile: feature.tile ?? '',
        featureId,
        height,
        minHeight: minHeight ?? 0,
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
        ...(minHeight !== undefined ? { minHeight } : {}),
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
        // A tile carries a buffer of its neighbours' ground, and the two copies of a polygon
        // crossing the seam lay flush over each other there, in one level of the landuse
        // order, and flickered for the whole strip (joinLandusePiecesJob).
        const cover = areaCover(props, kind);
        const area: WorldData['parks'][number] = { id: `${id}:${polygonIndex}`, kind, ...(cover ? { cover } : {}), rings: polygon.map(toLocal) };
        const pieces = polygon.map((ring) => clipRingToOwnTile(ring as Position[], feature.tile, acc.tiles));
        const wasCut = pieces.some((piece) => piece === null || piece.cut.includes(true));
        const cut = !wasCut
          ? undefined
          : pieces[0]
            ? pieces.filter((piece): piece is NonNullable<typeof piece> => piece !== null).map((piece) => toLocal(piece.ring))
            : null;
        if (feature.id === undefined) {
          if (cut === null) return;
          if (cut) area.rings = cut;
          acc.parks.push(area);
          return;
        }
        const key = `${feature.layer}:${feature.id}:${kind}:${cover ?? ''}`;
        const same = acc.landusePieces.get(key) ?? { tiles: new Set<string>(), copies: [] };
        same.tiles.add(feature.tile ?? '');
        same.copies.push({ area, cut });
        acc.landusePieces.set(key, same);
        acc.parks.push(area);
        return;
      }
      const pieces = polygon.map((ring) => clipRingToOwnTile(ring as Position[], feature.tile, acc.tiles));
      const outer = pieces[0];
      if (!outer) return;
      const kept = pieces.filter((piece): piece is NonNullable<typeof piece> => piece !== null);
      for (const piece of kept) flagTileBorder(piece, feature.tile);
      const area: WorldData['water'][number] = { id: `${id}:${polygonIndex}`, kind, rings: kept.map((piece) => toLocal(piece.ring)) };
      if (kept.some((piece) => piece.cut.includes(true))) area.seams = kept.map((piece) => (piece.cut.includes(true) ? piece.cut : undefined));
      acc.water.push(area);
    });
  } else if (feature.layer === 'place' && feature.geometry.type === 'Point') {
    if (typeof props.name !== 'string') return;
    const text = props.name;
    const detail = String(props.class ?? '');
    const point = lngLatToLocal(origin, { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] });
    // Every tile within reach of a place carries a copy of it.
    if (acc.districts.some((place) => place.text === text && place.detail === detail
      && Math.hypot(place.point.x - point.x, place.point.z - point.z) < SEAM_COPY_RADIUS)) return;
    acc.districts.push({ id, text, category: 'Place', detail, point });
  } else if (feature.layer === 'mountain_peak' && feature.geometry.type === 'Point') {
    // Without the tag there is no height, and Number(null) or Number('') would make one of 0.
    const ele = props.ele === undefined || props.ele === null || props.ele === '' ? Number.NaN : Number(props.ele);
    if (!Number.isFinite(ele)) return;
    const point = lngLatToLocal(origin, { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] });
    // Neighbouring tiles each carry a copy of a peak near their seam, a pixel or so apart.
    if (acc.heights.some((tag) => tag.ele === ele && Math.hypot(tag.point.x - point.x, tag.point.z - point.z) < SEAM_COPY_RADIUS)) return;
    acc.heights.push({ id, point, ele, ...(typeof props.name === 'string' ? { name: props.name } : {}) });
  } else if (feature.layer === 'poi' && feature.geometry.type === 'Point') {
    const point = lngLatToLocal(origin, { lng: feature.geometry.coordinates[0], lat: feature.geometry.coordinates[1] });
    if (props.entrance || props.door) acc.objects.push({ id, kind: 'entrance', point, properties: props });
    if (isStorefrontPoi(props)) acc.objects.push({ id: `${id}:storefront`, kind: 'storefront', point, properties: props });
    if (String(props.subclass ?? '') === 'fuel') acc.objects.push({ id: `${id}:fuel`, kind: 'fuel', point, properties: props });
    const outdoorKind = resolveOutdoorPoiKind(props);
    if (outdoorKind) {
      // Deduplicate buffered POIs duplicated across adjacent tile edges.
      const poiKey = `${outdoorKind}:${Math.round(point.x * 2)}:${Math.round(point.z * 2)}`;
      if (!acc.seenPois.has(poiKey)) {
        acc.seenPois.add(poiKey);
        acc.objects.push({ id: `${id}:${outdoorKind}`, kind: outdoorKind, point, properties: props });
      }
    }
    if (isPyramidPoi(props)) acc.pyramids.push(point);
    if (typeof props.name === 'string') {
      const label: WorldLabel = { id, text: props.name, category: 'POI', detail: String(props.class ?? props.subclass ?? 'place'), point };
      acc.labels.push(label);
      if (!UNHOUSED_POI_CLASSES.has(label.detail ?? '')) acc.names.push(label);
    }
  }
}

export function normalizeMapLibreFeatures(features: MapLibreFeature[], origin: LngLat): Omit<WorldData, 'source'> {
  const acc = createAccumulator(features);
  features.forEach((feature, index) => absorbFeature(acc, feature, index, origin));
  const join = joinLandusePiecesJob(acc);
  while (!join.next().done) { /* no frames to spread it over */ }
  const round = roundRoadBendsJob(acc.roads);
  while (!round.next().done) { /* nor here */ }
  const region = regionAt(origin);
  const finished = finishAccumulator(acc, region);
  const { places, buildings } = planPlaces(finished);
  return { ...finished, buildings: guessHeights(buildings, region), places };
}

const NORMALIZE_SLICE_BUDGET_MS = 6;

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const defaultNow = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

export async function normalizeMapLibreFeaturesInSlices(
  features: MapLibreFeature[],
  origin: LngLat,
  signal: AbortSignal,
  now: () => number = defaultNow,
): Promise<Omit<WorldData, 'source'>> {
  const acc = createAccumulator(features);
  const region = regionAt(origin);
  let deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
  for (let index = 0; index < features.length; index += 1) {
    absorbFeature(acc, features[index], index, origin);
    if (now() < deadline) continue;
    await yieldToBrowser();
    if (signal.aborted) throw signal.reason;
    deadline = now() + NORMALIZE_SLICE_BUDGET_MS;
  }
  const job = (function* () {
    yield* joinLandusePiecesJob(acc);
    yield* roundRoadBendsJob(acc.roads);
    return yield* dropOverlappingBuildingsJob(yield* settleBuildingPartsJob(acc.buildings), region);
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
  const finished = finishAccumulator(acc, region, step.value);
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
  return { ...finished, buildings: guessHeights(planned.value.buildings, region), places: planned.value.places };
}

export interface BuildingClipArea {
  center: LocalPoint;
  corridor: { from: LocalPoint; to: LocalPoint } | null;
  radiusMeters: number;
}

export function clipBuildingsToArea(buildings: WorldBuilding[], area: BuildingClipArea): WorldBuilding[] {
  return buildings.filter((building) => {
    const centroid = ringCentroid(building.rings[0] ?? []);
    return area.corridor
      ? withinLocalCorridor(centroid, area.corridor.from, area.corridor.to, area.radiusMeters)
      : withinLocalRadius(centroid, area.center, area.radiusMeters);
  });
}
