/**
 * Which building each shop on the map fronts, and where on that building its sign goes.
 *
 * Storefronts arrive as POIs: a point and a name, with no idea which building they are
 * in (isStorefrontPoi in maplibreProvider). Two things need to know. A building's facade
 * (facadeRecords.ts) puts a shopfront on the wall a shop faces. The shop's neon sign
 * (neonSigns.ts) then hangs on that shopfront's fascia. Both read the one match made
 * here, so a sign never hangs over a building that drew no shop.
 *
 * The match belongs to the snapshot, not the camera: facade records are cached per
 * snapshot, and a shopfront that came and went as the player turned would be worse than
 * none.
 */
import { shopfrontLevels } from './facadeOrnament';
import type { TerminalVelocityFacadeBuilding } from './facadeRecords';
import { pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import { forEachBuildingNear } from '@/world/roads/roadClearance';
import type { LocalPoint, WorldBuilding, WorldObject } from '@/world/types';

/**
 * A storefront this far outside every footprint fronts none of them. OSM puts a shop's
 * node inside its building or on the pavement in front of it. Past this it is a kiosk,
 * a market stall or a café pavilion in a park, and the block across the square has no
 * shop because of it.
 */
export const STOREFRONT_REACH = 16;

export interface StorefrontMatch {
  /** The storefront POIs each building fronts, by building id, in storefront id order. */
  byBuilding: Map<string, LocalPoint[]>;
  /** The building each storefront fronts, by the storefront object's id. */
  byStorefront: Map<string, WorldBuilding>;
}

/** Storefronts matched between yields: each is one grid query and an edge walk over the
 * few buildings it returns. */
const STOREFRONTS_PER_YIELD = 48;

function insideFootprint(point: LocalPoint, building: WorldBuilding): boolean {
  const outer = building.rings[0];
  if (!outer || outer.length < 3 || !pointInRing(point, outer)) return false;
  for (let index = 1; index < building.rings.length; index += 1) {
    if (pointInRing(point, building.rings[index])) return false;
  }
  return true;
}

function nearestEdgeDistanceSq(point: LocalPoint, ring: readonly LocalPoint[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let index = 0; index < ring.length; index += 1) {
    const distance = pointSegmentDistanceSquared(point.x, point.z, ring[index], ring[(index + 1) % ring.length]);
    if (distance < best) best = distance;
  }
  return best;
}

/**
 * Matches every storefront to the building it fronts. A footprint that holds the shop
 * wins over any that does not, however close: a shop's node inside a deep block is
 * nearer the block next door's wall than its own street wall more often than not. Among
 * equals the nearest edge decides, then the lower building id, so terrace neighbours
 * sharing a wall settle the same way whatever order the grid visits them in.
 */
export function* matchStorefrontsJob(
  objects: readonly WorldObject[],
  buildings: WorldBuilding[],
): Generator<void, StorefrontMatch, void> {
  const match: StorefrontMatch = { byBuilding: new Map(), byStorefront: new Map() };
  if (!buildings.length) return match;
  const storefronts = objects
    .filter((object) => object.kind === 'storefront')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const reachSq = STOREFRONT_REACH * STOREFRONT_REACH;
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let point: LocalPoint = { x: 0, z: 0 };
  let best: WorldBuilding | null = null;
  let bestInside = false;
  let bestDistance = Number.POSITIVE_INFINITY;
  const visit = (building: WorldBuilding) => {
    const ring = building.rings[0];
    if (!ring || ring.length < 3) return;
    const inside = insideFootprint(point, building);
    if (!inside && bestInside) return;
    const distance = nearestEdgeDistanceSq(point, ring);
    if (!inside && distance > reachSq) return;
    if (best && inside === bestInside && (distance > bestDistance
      || (distance === bestDistance && building.id >= best.id))) return;
    best = building;
    bestInside = inside;
    bestDistance = distance;
  };
  for (let index = 0; index < storefronts.length; index += 1) {
    if (index > 0 && index % STOREFRONTS_PER_YIELD === 0) yield;
    const shop = storefronts[index];
    point = shop.point;
    best = null;
    bestInside = false;
    bestDistance = Number.POSITIVE_INFINITY;
    // A footprint holding the point, or with an edge in reach of it, has a bounding box
    // reaching into this one.
    box.minX = point.x - STOREFRONT_REACH;
    box.maxX = point.x + STOREFRONT_REACH;
    box.minZ = point.z - STOREFRONT_REACH;
    box.maxZ = point.z + STOREFRONT_REACH;
    forEachBuildingNear(box, buildings, visit);
    const building = best as WorldBuilding | null;
    if (!building) continue;
    match.byStorefront.set(shop.id, building);
    const points = match.byBuilding.get(building.id);
    if (points) points.push(shop.point);
    else match.byBuilding.set(building.id, [shop.point]);
  }
  return match;
}

/** The whole match in one call, for callers outside the sliced world build. */
export function matchStorefronts(objects: readonly WorldObject[], buildings: WorldBuilding[]): StorefrontMatch {
  const job = matchStorefrontsJob(objects, buildings);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Names one wall of one building's facade: the signs and the facade agree on it. */
export function fasciaKey(buildingId: string, wallIndex: number): string {
  return `${buildingId}:${wallIndex}`;
}

/** Where on a shopfront a sign can hang: the middle of its fascia, over the shop. */
interface FasciaSlot {
  /** Which wall of the facade record. A building takes one sign per wall. */
  wallIndex: number;
  /** On the wall line, over the shop, kept far enough from the wall's ends for `maxWidth`. */
  x: number;
  z: number;
  /** World height of the fascia's centre line. */
  y: number;
  outwardX: number;
  outwardZ: number;
  /** The widest sign the wall holds there, and the tallest the fascia does. */
  maxWidth: number;
  maxHeight: number;
}

/** Bare fascia kept above and below a sign. */
const FASCIA_MARGIN = 0.05;
/** Bare wall kept beyond each end of a sign, past the shopfront's end pier. */
const FASCIA_END_CLEARANCE = 0.5;

/**
 * The fascia slot nearest `point` among the walls of `facade` that carry a shopfront, or
 * null when none does. The slot sits over the point's projection onto the wall, slid in
 * from the wall's ends far enough to keep a sign of `width` whole on it.
 */
export function shopfrontFasciaSlot(
  facade: TerminalVelocityFacadeBuilding,
  point: LocalPoint,
  width: number,
): FasciaSlot | null {
  let best: FasciaSlot | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  facade.walls.forEach((wall, wallIndex) => {
    const ornament = wall.ornament;
    if (!ornament?.shopfront || ornament.groundTop <= 0 || wall.shared) return;
    const signWidth = Math.min(width, wall.width - FASCIA_END_CLEARANCE * 2);
    if (signWidth <= 0) return;
    const alongX = Math.cos(wall.yaw);
    const alongZ = Math.sin(wall.yaw);
    const startX = wall.centerX - alongX * wall.width / 2;
    const startZ = wall.centerZ - alongZ * wall.width / 2;
    const along = (point.x - startX) * alongX + (point.z - startZ) * alongZ;
    const margin = FASCIA_END_CLEARANCE + signWidth / 2;
    const offset = Math.min(wall.width - margin, Math.max(margin, along));
    const x = startX + alongX * offset;
    const z = startZ + alongZ * offset;
    const distance = (point.x - x) ** 2 + (point.z - z) ** 2;
    if (distance >= bestDistance) return;
    const levels = shopfrontLevels(ornament.groundTop);
    const base = wall.centerY - wall.height / 2;
    bestDistance = distance;
    best = {
      wallIndex,
      x,
      z,
      y: base + (levels.fasciaTop + levels.fasciaBottom) / 2,
      outwardX: wall.outwardX,
      outwardZ: wall.outwardZ,
      maxWidth: signWidth,
      maxHeight: levels.fasciaTop - levels.fasciaBottom - FASCIA_MARGIN * 2,
    };
  });
  return best;
}
