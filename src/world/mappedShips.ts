/**
 * The ships in the map: vessels that lie at their quay for good, a hotel or a museum, and are
 * mapped as buildings. The tiles keep nothing of that but the footprint, so af Chapman came
 * out as a house five metres high standing on the water.
 *
 * They are told by it: long, narrow, and wholly on water. Taken out of the buildings, and left
 * to the game to moor a ship there (vehicles/shipField.ts).
 */
import { pointInRing, ringBounds } from '@/world/geo';
import type { LocalPoint, WorldArea, WorldBuilding, WorldShip } from './types';

/** Shorter than this, metres, it is a pontoon or a bathing hut. */
const LEAST_LENGTH = 24;
/** Times longer than wide. */
const LEAST_SLIMNESS = 3;
/** Two pieces of one ship, cut at a tile's border, lie nearer than this, metres. */
const SAME_SHIP = 12;

/** The smallest box round a ring: its middle, the way its long side runs, and its sides. */
function longBox(ring: readonly LocalPoint[]): Omit<WorldShip, 'id'> | null {
  let best: Omit<WorldShip, 'id'> | null = null;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    const edge = Math.hypot(b.x - a.x, b.z - a.z);
    if (edge < 0.3) continue;
    const ux = (b.x - a.x) / edge;
    const uz = (b.z - a.z) / edge;
    let minAlong = Infinity, maxAlong = -Infinity, minAcross = Infinity, maxAcross = -Infinity;
    for (const { x, z } of ring) {
      const along = x * ux + z * uz;
      const across = z * ux - x * uz;
      minAlong = Math.min(minAlong, along);
      maxAlong = Math.max(maxAlong, along);
      minAcross = Math.min(minAcross, across);
      maxAcross = Math.max(maxAcross, across);
    }
    const long = maxAlong - minAlong;
    const wide = maxAcross - minAcross;
    if (best && long * wide >= best.length * best.beam) continue;
    const along = (minAlong + maxAlong) / 2;
    const across = (minAcross + maxAcross) / 2;
    const turned = wide > long;
    best = {
      x: along * ux - across * uz, z: along * uz + across * ux,
      heading: turned ? Math.atan2(-uz, ux) : Math.atan2(ux, uz),
      length: Math.max(long, wide), beam: Math.min(long, wide),
    };
  }
  return best;
}

const known = new WeakMap<readonly WorldBuilding[], { water: readonly WorldArea[]; found: MappedShips }>();

interface MappedShips { buildings: WorldBuilding[]; ships: WorldShip[] }

/** `buildings` without the ships among them, and the ships. The same array back with none, for
 * the indexes kept by it. */
export function takeShips(buildings: WorldBuilding[], water: readonly WorldArea[]): MappedShips {
  const before = known.get(buildings);
  if (before?.water === water) return before.found;
  const boxes = water.map((area) => ringBounds(area.rings[0] ?? []));
  const afloat = (point: LocalPoint) => water.some((area, index) => {
    const box = boxes[index];
    return point.x >= box.minX && point.x <= box.maxX && point.z >= box.minZ && point.z <= box.maxZ
      && pointInRing(point, area.rings[0]) && !area.rings.slice(1).some((island) => pointInRing(point, island));
  });
  const ships: WorldShip[] = [];
  const taken = new Set<string>();
  for (const building of buildings) {
    const ring = building.rings[0];
    if (!ring || ring.length < 4 || building.rings.length > 1 || building.place || building.minHeight) continue;
    // By far the most are streets away from any water: the box first, which is cheap.
    const box = ringBounds(ring);
    if (Math.max(box.maxX - box.minX, box.maxZ - box.minZ) < LEAST_LENGTH * 0.7 || !afloat(ring[0])) continue;
    const ship = longBox(ring);
    if (!ship || ship.length < LEAST_LENGTH || ship.length < ship.beam * LEAST_SLIMNESS) continue;
    if (!afloat(ship) || !ring.every(afloat)) continue;
    taken.add(building.id);
    if (!ships.some((other) => Math.hypot(other.x - ship.x, other.z - ship.z) < SAME_SHIP)) ships.push({ id: building.id, ...ship });
  }
  const found = { buildings: taken.size ? buildings.filter(({ id }) => !taken.has(id)) : buildings, ships };
  known.set(buildings, { water, found });
  return found;
}
