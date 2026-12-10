import { PEDESTRIAN_STREET_KINDS } from '@/world/roads/roadStyle';
import { pointInRing } from '@/world/geo';
import { PavementOccupancy } from './pavementOccupancy';
import { keepNearestBy } from '@/world/placementBudget';
import { isInAnyWater, isPavementClear, roadReaches } from '@/world/roads/roadClearance';
import { boundsOfPoints } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea, WorldData, WorldObject, WorldRoad } from '@/world/types';

export const MAX_GENERATED_FURNITURE = 90;
/** Streets people walk, plus OSM's pedestrian streets: a square or a shopping street is
 * exactly where benches and bins belong. */
const STREET_KINDS: ReadonlySet<string> = new Set([...PEDESTRIAN_STREET_KINDS, 'pedestrian']);
const PARK_KINDS = new Set(['park', 'garden', 'recreation_ground']);
/** Meters along a street between one bin or bench and the next, alternating kerbs. */
export const FURNITURE_SPACING = 150;
/** In from the start of a way, which is usually a junction: a bin on the corner itself
 * stands in the crossing. */
const FIRST_FURNITURE = 35;
/** Beyond the paved edge, so a bench stands on the pavement rather than the kerb. */
const FURNITURE_SETBACK = 2.5;
/** Two placements closer than this read as one cluttered spot, and a generated bin beside
 * a surveyed one reads as a duplicate. */
const MIN_FURNITURE_SEPARATION = 6;
/** How tall each generated kind stands, for what a tree's lower branches must clear: a
 * bench's back, a bin's lid, a fountain's jet. */
const FURNITURE_TOP: Readonly<Record<string, number>> = { bench: 1.1, waste_basket: 0.9, fountain: 1.5 };
/** Roads examined between yields while skipping the ones nowhere near the anchor: each is
 * a handful of distance tests, so a whole snapshot is a few slices rather than one per
 * road. */
const ROADS_PER_YIELD = 64;

const objectPoint = (object: WorldObject): LocalPoint => object.point;

function inside(point: LocalPoint, area: WorldArea): boolean {
  return Boolean(area.rings[0] && pointInRing(point, area.rings[0])
    && !area.rings.slice(1).some((ring) => pointInRing(point, ring)));
}

/**
 * The yaw an object was placed with: a generated bench carries the one that turns it to
 * face its street. Anything without a usable value stands at 0, which is how every mapped
 * object has always stood — the provider gives a position and no orientation.
 */
export function objectYaw(object: WorldObject): number {
  const yaw = object.properties.yaw;
  return typeof yaw === 'number' && Number.isFinite(yaw) ? yaw : 0;
}

/**
 * Fills in benches, bins and park fountains around `anchor`, keeping at most
 * MAX_GENERATED_FURNITURE of them — the nearest, so a dense snapshot spends the budget on
 * the streets the player is on rather than on whichever roads its data listed first.
 *
 * `roads` is what the bins and benches line, and what they keep off. The world build
 * hands over the roads it is drawing near the anchor, the same array its lamps and
 * shelters were checked against, so this asks a road grid that already exists: against
 * the whole snapshot's roads, the first candidate built a grid of every one of them,
 * and that one slice was the longest in the stage.
 *
 * Each placement keeps out of what `occupancy` already holds (pavementOccupancy.ts: the
 * trees, the signals, shelters and lamps) and adds itself to it, which is what the post
 * boxes after it keep out of. The separation from every mapped object, entrances and shop
 * points included, is a rule of its own: those are not things on the pavement, but a bin
 * in a doorway or beside a surveyed one still reads as dropped there by a generator.
 *
 * Yields per candidate so a dense snapshot cannot hold the world builder's frame.
 */
export function* generateStreetFurniture(
  data: WorldData,
  anchor: LocalPoint,
  radius: number,
  occupancy: PavementOccupancy = new PavementOccupancy(),
  roads: WorldRoad[] = data.roads,
  /** Furniture per metre of street against FURNITURE_SPACING's (the Props setting): 2 is
   * twice as many, half as far apart. The fountains stay one a park. */
  density = 1,
): Generator<void, WorldObject[]> {
  const spacing = FURNITURE_SPACING / Math.max(0.1, density);
  const result: WorldObject[] = [];
  // Only what could be within the separation distance of a placement inside the radius:
  // a snapshot carries thousands of entrance and storefront points, and every candidate
  // used to scan all of them.
  const occupiedReachSq = (radius + MIN_FURNITURE_SEPARATION) ** 2;
  const occupied: LocalPoint[] = [];
  for (const object of data.objects) {
    const dx = object.point.x - anchor.x;
    const dz = object.point.z - anchor.z;
    if (dx * dx + dz * dz <= occupiedReachSq) occupied.push(object.point);
  }
  const place = (
    id: string,
    kind: string,
    point: LocalPoint,
    footprint: number,
    park?: WorldArea,
    yaw?: number,
  ) => {
    if (Math.hypot(point.x - anchor.x, point.z - anchor.z) > radius) return;
    if (occupied.some((other) => Math.hypot(point.x - other.x, point.z - other.z) < MIN_FURNITURE_SEPARATION)) return;
    if (!occupancy.isClear(point.x, point.z, footprint, FURNITURE_TOP[kind] ?? 0)) return;
    // Test the whole footprint, including corners, to keep props off shores and walls.
    for (const dx of [-footprint, 0, footprint]) {
      for (const dz of [-footprint, 0, footprint]) {
        const probe = { x: point.x + dx, z: point.z + dz };
        if (!isPavementClear(probe.x, probe.z, roads, 0.3, data.buildings)) return;
        if (isInAnyWater(probe.x, probe.z, data.water)) return;
        if (park && !inside(probe, park)) return;
      }
    }
    const object: WorldObject = { id, kind, point, properties: yaw === undefined ? { generated: true } : { generated: true, yaw } };
    result.push(object);
    occupied.push(point);
    occupancy.occupy(point.x, point.z, footprint, 'object', { owner: object, top: FURNITURE_TOP[kind] ?? 0 });
  };
  // Reserve space for park landmarks before the more numerous roadside objects.
  for (const park of data.parks) {
    if (!PARK_KINDS.has(park.kind)) continue;
    yield;
    const bounds = boundsOfPoints(park.rings[0] ?? []);
    if (!bounds || bounds.maxX - bounds.minX < 18 || bounds.maxZ - bounds.minZ < 18) continue;
    place(`furniture:${park.id}:fountain`, 'fountain', {
      x: (bounds.minX + bounds.maxX) / 2, z: (bounds.minZ + bounds.maxZ) / 2,
    }, 1.4, park);
  }
  for (let roadIndex = 0; roadIndex < roads.length; roadIndex += 1) {
    if (roadIndex % ROADS_PER_YIELD === 0) yield;
    const road = roads[roadIndex];
    if (!STREET_KINDS.has(road.kind) || (road.structure && road.structure !== 'ground')) continue;
    const offset = road.width / 2 + FURNITURE_SETBACK;
    // Nothing on a road wholly outside the radius can be placed, so it is not walked.
    if (!roadReaches(road, anchor, radius + offset)) continue;
    yield;
    let along = 0;
    let next = FIRST_FURNITURE;
    let slot = 0;
    for (let index = 1; index < road.points.length; index += 1) {
      const a = road.points[index - 1];
      const b = road.points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 0.001) continue;
      const dirX = (b.x - a.x) / length;
      const dirZ = (b.z - a.z) / length;
      while (next <= along + length) {
        yield;
        const t = (next - along) / length;
        const side = slot % 2 === 0 ? 1 : -1;
        const point = {
          x: a.x + (b.x - a.x) * t - dirZ * offset * side,
          z: a.z + (b.z - a.z) * t + dirX * offset * side,
        };
        const kind = slot % 3 === 2 ? 'bench' : 'waste_basket';
        // A bench turns its seat (local +Z) back toward the centreline, the same facing
        // as a shelter's open side. Without it every bench faced world +Z: square to the
        // kerb on a north-south street, back to the road on half of the east-west ones.
        const yaw = kind === 'bench' ? Math.atan2(dirZ * side, -dirX * side) : undefined;
        place(`furniture:${road.id}:${slot}`, kind, point, kind === 'bench' ? 1 : 0.3, undefined, yaw);
        slot += 1;
        next += spacing;
      }
      along += length;
    }
  }
  // The cap grows with the density: dense streets would otherwise lose the far end of the
  // reach, not get denser.
  return keepNearestBy(result, objectPoint, anchor, Math.round(MAX_GENERATED_FURNITURE * Math.max(1, density)));
}
