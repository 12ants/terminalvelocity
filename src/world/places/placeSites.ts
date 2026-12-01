/**
 * Which mapped amenities become places the player can walk into, and the building each is
 * drawn in (WorldPlace, WorldBuilding.place).
 *
 * A place is drawn as a shell of its own with an interior, in place of the facades, so it
 * can only be one whose building is the whole of it: a low, roughly rectangular building
 * standing on its own, which a filling station's shop, a kiosk or a burger bar usually is
 * and a café on the ground floor of a block of flats never is. A shop or a diner is made a
 * place only where its POI stands in such a building ("where possible"); a filling station
 * is made one wherever there is room, with a shop of its own added where the map has none
 * near it, and a canopy over the pumps between the shop and the street.
 *
 * Pure: the same snapshot gives the same places, so a place streamed in again stands where
 * it stood.
 */
import { minAreaOrientedRect, polygonArea } from '@/world/orientedRect';
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import { isBusDrivableKind } from '@/world/roads/roadStyle';
import { boundsOfPoints, boundsOverlap, createSpatialGrid, type Bounds, type SpatialGrid } from '@/world/spatialGrid';
import type {
  LocalPoint, PlaceKind, PlaceRect, WorldArea, WorldBuilding, WorldObject, WorldPlace, WorldRoad,
} from '@/world/types';
import { polylineHitsRect, rectCorners, rectHitsRing, rectToWorld, rectsOverlap, turnRect } from './placeRect';

/** OpenMapTiles subclasses of a storefront POI that are a shop inside: aisles, a till. */
const SHOP_USES: ReadonlySet<string> = new Set([
  'convenience', 'kiosk', 'supermarket', 'pharmacy', 'chemist', 'bakery', 'alcohol', 'newsagent',
  'variety_store', 'general', 'deli',
]);
/** And those that are somewhere to eat: tables, a counter. */
const DINER_USES: ReadonlySet<string> = new Set(['fast_food', 'cafe', 'restaurant']);

/** The kind of place a POI is, or null for one that is no place. */
export function placeKindOf(object: WorldObject): { kind: PlaceKind; use: string } | null {
  if (object.kind === 'fuel') return { kind: 'fuel', use: 'fuel' };
  if (object.kind !== 'storefront') return null;
  const use = String(object.properties.subclass ?? '').toLowerCase();
  if (SHOP_USES.has(use)) return { kind: 'shop', use };
  if (DINER_USES.has(use)) return { kind: 'diner', use };
  return null;
}

interface HostLimits {
  minArea: number;
  maxArea: number;
  minSide: number;
  maxSide: number;
  /** How far from the POI a building may be and still be the one it is in. A filling
   * station's POI is often its forecourt's, metres from the shop; a shop's is at its door. */
  reach: number;
  /** The least of its fitted rectangle a footprint may fill. Under it the footprint is an L
   * or a T, and the shell, which is the rectangle, stands out over what is beside it. A
   * station's shop is often mapped in one outline with its canopy or car wash; its
   * rectangle is taken all the same where it is clear of everything round it. */
  minFill: number;
}

const HOST_LIMITS: Record<PlaceKind, HostLimits> = {
  fuel: { minArea: 30, maxArea: 700, minSide: 4.5, maxSide: 40, reach: 25, minFill: 0.6 },
  shop: { minArea: 16, maxArea: 900, minSide: 3.5, maxSide: 45, reach: 3, minFill: 0.8 },
  diner: { minArea: 25, maxArea: 700, minSide: 4, maxSide: 40, reach: 3, minFill: 0.8 },
};

/** Taller than this is more than a storey or two: a block with a shop in it, not a shop. */
const MAX_HOST_HEIGHT = 8.5;
/** Two POIs of one kind this close are one place mapped twice, or a tile seam's copy. */
const DUPLICATE_REACH = 15;
/** How far a building may be from the street it is turned to face. */
const STREET_REACH = 90;
/** The ground in front of a door that must be free of other buildings and water: a door
 * that opens onto a wall is no door. */
const DOORWAY = { halfWidth: 1.4, depth: 2.2 };
/** Canopy sizes tried, largest first: two pump islands, then one. */
const CANOPY_SIZES = [{ halfWidth: 8, halfDepth: 4.5 }, { halfWidth: 5.5, halfDepth: 4 }];
/** Gaps tried between the shop's front and its canopy: room to walk, then to park. */
const CANOPY_GAPS = [3, 5.5];
/** A filling station with no shop on the map gets one about this size. */
const ADDED_SHOP = { halfWidth: 5, halfDepth: 3.5, height: 4.2 };
/** Where an added shop is tried, as [back, aside]: `back` in canopy-and-shop depths behind
 * the POI (1 puts the canopy over the POI, 0 the shop on it), `aside` metres along the
 * street. The POI is the forecourt's middle, or its entrance, or its shop. */
const ADDED_SHOP_SPOTS: ReadonlyArray<readonly [number, number]> = [
  [1, 0], [0, 0], [1, 7], [1, -7], [0.5, 0], [1.4, 0], [0, 9], [0, -9],
];
/** How far a shell may reach into a neighbour it shares a wall with: mapped party walls
 * cross by a few centimetres, and a shop built against its car wash shares one. */
const NEIGHBOUR_SLOP = 0.4;
/** A host filling this much of its rectangle stands where its shell does: what it stood
 * over (a pavement drawn wider than the map's) it stands over either way. */
const WELL_FILLED = 0.85;
/** Kept between two places, and between a place and the buildings round it. */
const PLACE_MARGIN = 0.5;
/** Road classes a forecourt may lie over: the drives into it and the paths across it. */
const FORECOURT_WAYS: ReadonlySet<string> = new Set([
  'service', 'track', 'path', 'footway', 'cycleway', 'pedestrian', 'steps', 'bridleway', 'corridor',
]);
/** Candidates planned between two yields of planPlacesJob. */
const CANDIDATES_PER_SLICE = 6;

interface Candidate {
  kind: PlaceKind;
  use: string;
  name?: string;
  point: LocalPoint;
}

export interface PlannedPlaces {
  places: WorldPlace[];
  /** The input buildings, those housing a place marked with it, and one added for each
   * filling station the map has no building for. */
  buildings: WorldBuilding[];
}

interface PlaceInput {
  objects: readonly WorldObject[];
  buildings: readonly WorldBuilding[];
  roads: readonly WorldRoad[];
  water: readonly WorldArea[];
}

const KIND_ORDER: Record<PlaceKind, number> = { fuel: 0, shop: 1, diner: 2 };

function nameOf(properties: Record<string, unknown>): string | undefined {
  const name = properties.name ?? properties['name:latin'] ?? properties.name_en;
  return typeof name === 'string' && name.trim() ? name.trim() : undefined;
}

function candidatesOf(objects: readonly WorldObject[]): Candidate[] {
  const found: Candidate[] = [];
  for (const object of objects) {
    const kind = placeKindOf(object);
    if (!kind) continue;
    const name = nameOf(object.properties);
    found.push({ ...kind, ...(name ? { name } : {}), point: object.point });
  }
  // Stations first, since they need the most room; then by position, not by tile, so two
  // snapshots holding the same POIs from different tiles settle any contest the same way.
  found.sort((a, b) => (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.point.x - b.point.x) || (a.point.z - b.point.z));
  const kept: Candidate[] = [];
  // Filed by DUPLICATE_REACH cells, so a twin is looked for in the nine round a POI rather
  // than in every POI kept: a city snapshot has thousands of restaurants and cafés.
  const cells = new Map<number, Candidate[]>();
  const cellOf = (value: number) => Math.floor(value / DUPLICATE_REACH);
  const cellKey = (cx: number, cz: number) => (cx + 0x8000) * 0x10000 + (cz + 0x8000);
  for (const candidate of found) {
    const cx = cellOf(candidate.point.x);
    const cz = cellOf(candidate.point.z);
    let twin = false;
    for (let dx = -1; dx <= 1 && !twin; dx += 1) {
      for (let dz = -1; dz <= 1 && !twin; dz += 1) {
        twin = (cells.get(cellKey(cx + dx, cz + dz)) ?? []).some((other) => other.kind === candidate.kind
          && Math.hypot(other.point.x - candidate.point.x, other.point.z - candidate.point.z) < DUPLICATE_REACH);
      }
    }
    if (twin) continue;
    kept.push(candidate);
    const key = cellKey(cx, cz);
    const cell = cells.get(key);
    if (cell) cell.push(candidate);
    else cells.set(key, [candidate]);
  }
  return kept;
}

function boxAround(point: LocalPoint, reach: number): Bounds {
  return { minX: point.x - reach, maxX: point.x + reach, minZ: point.z - reach, maxZ: point.z + reach };
}

function rectBounds(rect: PlaceRect, margin: number): Bounds {
  return boundsOfPoints(rectCorners(rect, margin))!;
}

/** Distance from `point` to the nearest edge of `ring`, 0 inside it. */
function distanceToRing(point: LocalPoint, ring: readonly LocalPoint[]): number {
  if (pointInRing(point, ring as LocalPoint[])) return 0;
  let best = Infinity;
  for (let index = 0; index < ring.length; index += 1) {
    best = Math.min(best, pointSegmentDistanceSquared(point.x, point.z, ring[index], ring[(index + 1) % ring.length]));
  }
  return Math.sqrt(best);
}

interface Context {
  buildingGrid: SpatialGrid<WorldBuilding>;
  /** Each building's footprint box, for the cheap reject ahead of a ring walk. */
  buildingBounds: Map<WorldBuilding, Bounds>;
  roadGrid: SpatialGrid<WorldRoad>;
  /** Water with its outer ring's box: a lake's ring is thousands of points, so it is only
   * walked for a rectangle inside its box. */
  water: Array<{ ring: readonly LocalPoint[]; bounds: Bounds }>;
  taken: Set<string>;
  placed: PlaceRect[];
}

/** Whether a building may be a place's shell. */
function canHost(building: WorldBuilding, limits: HostLimits): PlaceRect | null {
  const ring = building.rings[0];
  if (!ring || ring.length < 4 || building.rings.length > 1 || building.place) return null;
  if (building.height > MAX_HOST_HEIGHT || (building.appearance?.levels ?? 1) > 2) return null;
  const area = polygonArea(ring);
  if (area < limits.minArea || area > limits.maxArea) return null;
  const rect = minAreaOrientedRect(ring);
  const short = 2 * Math.min(rect.halfWidth, rect.halfDepth);
  const long = 2 * Math.max(rect.halfWidth, rect.halfDepth);
  if (short < limits.minSide || long > limits.maxSide) return null;
  if (area / (4 * rect.halfWidth * rect.halfDepth) < limits.minFill) return null;
  return rect;
}

/** The point of the nearest street to `point`, or null when none is within reach. A shop's
 * front may face a footpath (a kiosk in a park); a filling station's faces a road. */
function nearestStreetPoint(point: LocalPoint, kind: PlaceKind, context: Context): LocalPoint | null {
  let best: LocalPoint | null = null;
  let bestSq = STREET_REACH * STREET_REACH;
  context.roadGrid.forEachNear(boxAround(point, STREET_REACH), (road) => {
    if (road.structure === 'tunnel' || road.structure === 'bridge') return;
    if (kind === 'fuel' && !isBusDrivableKind(road.kind)) return;
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      const distanceSq = pointSegmentDistanceSquared(point.x, point.z, a, b);
      if (distanceSq >= bestSq) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.z - a.z) * dz) / lengthSq)) : 0;
      bestSq = distanceSq;
      best = { x: a.x + dx * t, z: a.z + dz * t };
    }
  });
  return best;
}

/** Whether `rect` keeps clear of every building but `except`, by `margin`, and of water. */
function clearOfBuildingsAndWater(rect: PlaceRect, context: Context, except: WorldBuilding | null, margin = PLACE_MARGIN): boolean {
  let hit = false;
  context.buildingGrid.anyNear(rectBounds(rect, margin), (building) => {
    if (building === except || !building.rings[0]) return false;
    hit = rectHitsRing(rect, building.rings[0], margin);
    return hit;
  });
  if (hit) return false;
  const bounds = rectBounds(rect, 0);
  return !context.water.some((area) => boundsOverlap(bounds, area.bounds) && rectHitsRing(rect, area.ring));
}

/** Whether `rect` keeps off every road but those a forecourt may lie over (`forecourt`), or
 * off every one but a path (a building). */
function clearOfRoads(rect: PlaceRect, context: Context, forecourt: boolean): boolean {
  let hit = false;
  const reach = Math.max(rect.halfWidth, rect.halfDepth) + 10;
  context.roadGrid.anyNear(boxAround(rect.center, reach), (road) => {
    if (road.structure === 'tunnel' || road.structure === 'bridge') return false;
    if (forecourt ? FORECOURT_WAYS.has(road.kind) : !isBusDrivableKind(road.kind)) return false;
    hit = polylineHitsRect(road.points, rect, road.width / 2 + (forecourt ? 1 : PLACE_MARGIN));
    return hit;
  });
  return !hit;
}

function clearOfPlaces(rect: PlaceRect, context: Context): boolean {
  return !context.placed.some((other) => rectsOverlap(rect, other, PLACE_MARGIN * 2));
}

/** The ground in front of a shop's door, which must be free. */
function doorway(shop: PlaceRect): PlaceRect {
  return {
    center: rectToWorld(shop, 0, shop.halfDepth + DOORWAY.depth / 2 + 0.1),
    angle: shop.angle,
    halfWidth: DOORWAY.halfWidth,
    halfDepth: DOORWAY.depth / 2,
  };
}

/** A canopy in front of `shop` that fits, or null. */
function fitCanopy(shop: PlaceRect, context: Context, host: WorldBuilding | null): PlaceRect | null {
  for (const size of CANOPY_SIZES) {
    for (const gap of CANOPY_GAPS) {
      const canopy: PlaceRect = {
        center: rectToWorld(shop, 0, shop.halfDepth + gap + size.halfDepth),
        angle: shop.angle,
        ...size,
      };
      if (clearOfBuildingsAndWater(canopy, context, host) && clearOfRoads(canopy, context, true) && clearOfPlaces(canopy, context)) {
        return canopy;
      }
    }
  }
  return null;
}

/** The shop's rectangle turned to each side in order of how squarely it faces `street`. */
function turnsTowards(rect: PlaceRect, street: LocalPoint | null): PlaceRect[] {
  const turns = [0, 1, 2, 3].map((turn) => turnRect(rect, turn));
  if (!street) {
    // No street to face: the long side is the front, as a shop's usually is.
    return turns.sort((a, b) => b.halfWidth - a.halfWidth);
  }
  const dx = street.x - rect.center.x;
  const dz = street.z - rect.center.z;
  const facing = (turned: PlaceRect) => -Math.sin(turned.angle) * dx + Math.cos(turned.angle) * dz;
  return turns.sort((a, b) => facing(b) - facing(a));
}

function closedRing(rect: PlaceRect): LocalPoint[] {
  const corners = rectCorners(rect);
  return [...corners, { ...corners[0] }];
}

function placeId(kind: PlaceKind, rect: PlaceRect): string {
  return `place:${kind}:${Math.round(rect.center.x)}:${Math.round(rect.center.z)}`;
}

interface Planned {
  place: WorldPlace;
  host: WorldBuilding | null;
  added: WorldBuilding | null;
}

interface Host {
  building: WorldBuilding;
  rect: PlaceRect;
  distance: number;
}

/**
 * The buildings a POI may be in, nearest first: the one round the POI, or for a filling
 * station any within reach. `blocked` when the POI stands in a building that cannot be one,
 * whose ground floor the place is then part of: any such building for a shop or a diner,
 * one taller than a storey or two for a station (a low one is its own canopy, mapped as a
 * building, or a forecourt mapped with its car wash).
 */
function findHosts(candidate: Candidate, context: Context): { hosts: Host[]; blocked: boolean } {
  const limits = HOST_LIMITS[candidate.kind];
  const hosts: Host[] = [];
  let blocked = false;
  const seen = new Set<WorldBuilding>();
  const reachBox = boxAround(candidate.point, limits.reach);
  context.buildingGrid.forEachNear(reachBox, (building) => {
    if (seen.has(building)) return;
    seen.add(building);
    const ring = building.rings[0];
    const bounds = context.buildingBounds.get(building);
    if (!ring || ring.length < 3 || !bounds || !boundsOverlap(bounds, reachBox)) return;
    const distance = distanceToRing(candidate.point, ring);
    if (distance > limits.reach) return;
    const rect = context.taken.has(building.id) ? null : canHost(building, limits);
    if (rect) {
      hosts.push({ building, rect, distance });
    } else if (distance === 0 && (candidate.kind !== 'fuel' || building.height > MAX_HOST_HEIGHT)) {
      blocked = true;
    }
  });
  hosts.sort((a, b) => (a.distance - b.distance) || (a.building.id < b.building.id ? -1 : 1));
  return { hosts, blocked };
}

function planHosted(candidate: Candidate, host: WorldBuilding, fitted: PlaceRect, context: Context): Planned | null {
  // The shell is the fitted rectangle, which stands past a footprint that does not fill it:
  // into a neighbour it touches by more than the map's own slop, or out over a street.
  const fill = polygonArea(host.rings[0]) / (4 * fitted.halfWidth * fitted.halfDepth);
  if (!clearOfBuildingsAndWater(fitted, context, host, -NEIGHBOUR_SLOP)) return null;
  if (fill < WELL_FILLED && !clearOfRoads(fitted, context, true)) return null;
  const street = nearestStreetPoint(fitted.center, candidate.kind, context);
  let fallback: PlaceRect | null = null;
  for (const shop of turnsTowards(fitted, street)) {
    if (!clearOfBuildingsAndWater(doorway(shop), context, host) || !clearOfPlaces(shop, context)) continue;
    if (candidate.kind !== 'fuel') return planned(candidate, shop, host.height, host, null, null);
    const canopy = fitCanopy(shop, context, host);
    if (canopy) return planned(candidate, shop, host.height, host, null, canopy);
    fallback ??= shop;
  }
  return fallback ? planned(candidate, fallback, host.height, host, null, null) : null;
}

/** A filling station the map has no shop for: a shop and a canopy laid out from its POI,
 * the canopy over the POI (a forecourt's own point) with the shop behind it, or the shop on
 * the POI with the canopy in front, whichever fits. */
function planAdded(candidate: Candidate, context: Context): Planned | null {
  const street = nearestStreetPoint(candidate.point, 'fuel', context);
  if (!street) return null;
  const dx = street.x - candidate.point.x;
  const dz = street.z - candidate.point.z;
  const length = Math.hypot(dx, dz);
  if (length < 1e-3) return null;
  const front = { x: dx / length, z: dz / length };
  const angle = Math.atan2(-front.x, front.z);
  const behind = ADDED_SHOP.halfDepth + CANOPY_GAPS[0] + CANOPY_SIZES[0].halfDepth;
  for (const [back, aside] of ADDED_SHOP_SPOTS.map(([b, a]) => [b * behind, a])) {
    const shop: PlaceRect = {
      center: { x: candidate.point.x - front.x * back + front.z * aside, z: candidate.point.z - front.z * back - front.x * aside },
      angle,
      halfWidth: ADDED_SHOP.halfWidth,
      halfDepth: ADDED_SHOP.halfDepth,
    };
    // Off the streets, but not off the forecourt's own drives, which run all round a POI.
    if (!clearOfBuildingsAndWater(shop, context, null) || !clearOfRoads(shop, context, true) || !clearOfPlaces(shop, context)) continue;
    const canopy = fitCanopy(shop, context, null);
    if (!canopy) continue;
    const id = placeId('fuel', shop);
    const added: WorldBuilding = {
      id: `${id}:building`,
      height: ADDED_SHOP.height,
      rings: [closedRing(shop)],
      properties: { class: 'commercial', type: 'commercial' },
      place: id,
    };
    return planned(candidate, shop, ADDED_SHOP.height, null, added, canopy);
  }
  return null;
}

function planned(
  candidate: Candidate,
  shop: PlaceRect,
  height: number,
  host: WorldBuilding | null,
  added: WorldBuilding | null,
  canopy: PlaceRect | null,
): Planned {
  const id = placeId(candidate.kind, shop);
  return {
    place: {
      id,
      kind: candidate.kind,
      use: candidate.use,
      ...(candidate.name ? { name: candidate.name } : {}),
      shop,
      height,
      buildingId: added?.id ?? host!.id,
      ...(canopy ? { canopy } : {}),
    },
    host,
    added,
  };
}

/** planPlaces in slices: yields between every few candidates, for the provider to run
 * between its normalize slices. */
export function* planPlacesJob(input: PlaceInput): Generator<void, PlannedPlaces, void> {
  const candidates = candidatesOf(input.objects);
  if (!candidates.length) return { places: [], buildings: input.buildings.slice() };
  yield;
  const buildingBounds = new Map<WorldBuilding, Bounds>();
  for (const building of input.buildings) {
    const bounds = boundsOfPoints(building.rings[0] ?? []);
    if (bounds) buildingBounds.set(building, bounds);
  }
  yield;
  const context: Context = {
    buildingGrid: createSpatialGrid(input.buildings, (building) => buildingBounds.get(building) ?? null, { cellMeters: 32 }),
    buildingBounds,
    roadGrid: createSpatialGrid(input.roads, (road) => boundsOfPoints(road.points), { cellMeters: 64 }),
    water: input.water.flatMap((area) => {
      const ring = area.rings[0];
      const bounds = ring && ring.length >= 3 ? boundsOfPoints(ring) : null;
      return ring && bounds ? [{ ring, bounds }] : [];
    }),
    taken: new Set(),
    placed: [],
  };
  yield;
  const places: WorldPlace[] = [];
  /** Place id by the id of the building it is in. */
  const housed = new Map<string, string>();
  const added: WorldBuilding[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    if (index > 0 && index % CANDIDATES_PER_SLICE === 0) yield;
    const candidate = candidates[index];
    const { hosts, blocked } = findHosts(candidate, context);
    if (blocked) continue;
    let plan: Planned | null = null;
    for (const host of hosts) {
      plan = planHosted(candidate, host.building, host.rect, context);
      if (plan) break;
    }
    if (!plan && candidate.kind === 'fuel') plan = planAdded(candidate, context);
    if (!plan) continue;
    places.push(plan.place);
    context.placed.push(plan.place.shop);
    if (plan.place.canopy) context.placed.push(plan.place.canopy);
    if (plan.host) {
      context.taken.add(plan.host.id);
      housed.set(plan.host.id, plan.place.id);
    }
    if (plan.added) added.push(plan.added);
  }
  // A host's footprint becomes the shell's rectangle, so what keeps out of buildings (a
  // lamp, a tree, a spawn) keeps out of all of the shell.
  const shells = new Map(places.map((place) => [place.id, place.shop]));
  const buildings = input.buildings.map((building) => {
    const place = housed.get(building.id);
    return place ? { ...building, rings: [closedRing(shells.get(place)!)], place } : building;
  });
  return { places, buildings: added.length ? [...buildings, ...added] : buildings };
}

/** The places in a snapshot, and its buildings with those that house one marked. */
export function planPlaces(input: PlaceInput): PlannedPlaces {
  const job = planPlacesJob(input);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
