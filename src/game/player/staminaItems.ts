/**
 * Where the stamina items are: a pure function of the map, never of when it was built.
 *
 * The world is cut into ITEM_CELL_METERS squares, and each square holds at most one item,
 * at a place drawn from an integer hash of the square's own indices. So the same square
 * always offers the same item at the same spot, whatever order the tiles streamed in, how
 * often the world rebuilt, or which way the player came. What the map then says about that
 * spot decides only whether the item is there and at what height: never in water, on the
 * roof where the spot falls inside a building (which makes the roofs worth climbing), on the
 * ground anywhere else.
 *
 * The runtime asks again only when the player crosses into another square or the world or
 * physics data under it changes, and keeps the answer in between.
 */
import { pointInRing } from '@/world/geo';
import { buildingColliderDescriptor, descriptorCovers } from '@/world/buildings/buildingColliders';
import { roofSurfaceHeight } from '@/world/buildings/roofVolumes';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import type { TerrainClearance, TerrainIndex } from '@/world/terrain/terrain';

/** Side of one square, in metres: about a city block. Saved items are known by their square,
 * so another size would hand every save's items back. */
export const ITEM_CELL_METERS = 48;
/** Squares placed on each side of the player's own: a 5 x 5 patch, out to 96 to 144 m. */
export const ITEM_REACH_CELLS = 2;
/** Most items placed at once, which is what the instanced mesh is sized for. */
export const ITEM_CAPACITY = (2 * ITEM_REACH_CELLS + 1) ** 2;
/** Share of squares that hold an item at all: one in 250, so two or so to a square
 * kilometre, and most trips pass none. It was 0.4 until 2026-12-24, one on nearly every
 * street. Lowering it only takes items away, so what a save has collected stays right. */
export const ITEM_CELL_CHANCE = 0.004;
/** How far inside its square an item is drawn, so two neighbouring squares' items are never
 * closer than twice this. */
export const ITEM_CELL_MARGIN = 6;
/** Salt for the square hash, so this layout is not the same draw as anything else hashed
 * from cell indices. */
const ITEM_SALT = 0x5ba11;

/** The square a coordinate falls in, along one axis. */
export function itemCell(meters: number): number {
  return Math.floor(meters / ITEM_CELL_METERS);
}

/** Folds a signed integer onto the non-negative ones: 0, -1, 1, -2, 2 ... to 0, 1, 2, 3, 4. */
function zigzag(n: number): number {
  return n >= 0 ? 2 * n : -2 * n - 1;
}

/**
 * One integer per square, the same for the same square and different for every other.
 *
 * Deliberately not `row * columns + column`: that form only holds inside a fixed extent,
 * and the item squares have none, since the player can walk anywhere. Szudzik's pairing of
 * the two zigzagged indices is one-to-one over every pair of integers, negative included,
 * and stays an exact integer for any square under 2^25 squares from the origin, which is
 * further than the planet is wide.
 */
export function itemCellKey(cellX: number, cellZ: number): number {
  const a = zigzag(cellX);
  const b = zigzag(cellZ);
  return a >= b ? a * a + a + b : a + b * b;
}

/** A 32-bit integer finaliser (the lowbias32 constants): every input bit reaches every
 * output bit, so neighbouring squares draw unrelated places. */
function mix32(value: number): number {
  let h = value | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The square's own hash. Both indices are mixed in turn rather than summed, so (a, b) and
 * (b, a) do not draw the same place. */
function itemCellHash(cellX: number, cellZ: number): number {
  return mix32(ITEM_SALT ^ mix32(cellX ^ mix32(cellZ)));
}

const UNIT = 2 ** 32;

interface ItemCandidate {
  key: number;
  x: number;
  z: number;
}

/** The place a square offers, or null when it offers none. The map is not consulted. */
export function itemCandidate(cellX: number, cellZ: number): ItemCandidate | null {
  const hash = itemCellHash(cellX, cellZ);
  if (mix32(hash ^ 1) / UNIT >= ITEM_CELL_CHANCE) return null;
  const span = ITEM_CELL_METERS - 2 * ITEM_CELL_MARGIN;
  return {
    key: itemCellKey(cellX, cellZ),
    x: cellX * ITEM_CELL_METERS + ITEM_CELL_MARGIN + (mix32(hash ^ 2) / UNIT) * span,
    z: cellZ * ITEM_CELL_METERS + ITEM_CELL_MARGIN + (mix32(hash ^ 3) / UNIT) * span,
  };
}

/**
 * The roof a point is under: the height to put an item on, null outside every building, or
 * 'unreachable' where the building's collider has no box under the point (the tip of a
 * sharp corner its walls are cut back from, see footprintBoxes.ts). Nothing can stand
 * there, so an item would float over a gap the ball can only fall into.
 */
type ItemRoof = number | 'unreachable' | null;

export interface ItemPlacementQuery {
  isWater(x: number, z: number): boolean;
  /** One answer per point, in order. Asked once per placement, for every candidate that is
   * not in water, so a scan of the buildings is paid once and not once per item. */
  roofsAt(points: readonly LocalPoint[]): ItemRoof[];
  groundAt(x: number, z: number): number;
}

export interface PlacedItem {
  key: number;
  x: number;
  /** The surface the item stands on: the ground or a roof. It is drawn hovering over it. */
  y: number;
  z: number;
  onRoof: boolean;
}

/**
 * Every item around the square (cellX, cellZ) that has not been collected: the squares
 * within ITEM_REACH_CELLS, in a fixed order.
 */
export function placeItemsAround(
  cellX: number,
  cellZ: number,
  collected: ReadonlySet<number>,
  query: ItemPlacementQuery,
): PlacedItem[] {
  const candidates: ItemCandidate[] = [];
  for (let dz = -ITEM_REACH_CELLS; dz <= ITEM_REACH_CELLS; dz += 1) {
    for (let dx = -ITEM_REACH_CELLS; dx <= ITEM_REACH_CELLS; dx += 1) {
      const candidate = itemCandidate(cellX + dx, cellZ + dz);
      if (!candidate || collected.has(candidate.key)) continue;
      if (query.isWater(candidate.x, candidate.z)) continue;
      candidates.push(candidate);
    }
  }
  const roofs = query.roofsAt(candidates);
  const placed: PlacedItem[] = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    const roof = roofs[index];
    if (roof === 'unreachable') continue;
    placed.push({
      key: candidate.key,
      x: candidate.x,
      y: roof ?? query.groundAt(candidate.x, candidate.z),
      z: candidate.z,
      onRoof: roof !== null,
    });
  }
  return placed;
}

/**
 * ItemPlacementQuery.roofsAt over a snapshot's footprints, at the heights the physics
 * world builds its colliders to (buildingColliderDescriptor, from the same terrain), so an
 * item on a roof sits on what the ball can actually stand on.
 *
 * One pass over the buildings, with each footprint's box worked out in place: building
 * and keeping an index of ten thousand footprints to answer two dozen points every block
 * walked would cost more than it saves. Where footprints overlap the highest roof wins.
 */
export function roofsForItems(
  points: readonly LocalPoint[],
  buildings: readonly WorldBuilding[],
  terrain: readonly TerrainClearance[] | TerrainIndex,
): ItemRoof[] {
  const answers: ItemRoof[] = points.map(() => null);
  if (points.length === 0) return answers;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  for (const building of buildings) {
    const outer = building.rings[0];
    if (!outer || outer.length < 3) continue;
    let bMinX = Infinity;
    let bMaxX = -Infinity;
    let bMinZ = Infinity;
    let bMaxZ = -Infinity;
    for (const vertex of outer) {
      if (vertex.x < bMinX) bMinX = vertex.x;
      if (vertex.x > bMaxX) bMaxX = vertex.x;
      if (vertex.z < bMinZ) bMinZ = vertex.z;
      if (vertex.z > bMaxZ) bMaxZ = vertex.z;
    }
    if (bMaxX < minX || bMinX > maxX || bMaxZ < minZ || bMinZ > maxZ) continue;
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index];
      if (point.x < bMinX || point.x > bMaxX || point.z < bMinZ || point.z > bMaxZ) continue;
      if (!insideFootprint(point, building.rings)) continue;
      const roof = solidRoofAt(building, terrain, point);
      const previous = answers[index];
      if (roof === 'unreachable') {
        if (previous === null) answers[index] = 'unreachable';
      } else if (previous === null || previous === 'unreachable' || roof > previous) {
        answers[index] = roof;
      }
    }
  }
  return answers;
}

/** How high over its surface an item's centre is drawn, before its bob: about a ball's
 * height, so rolling into it and walking into it both reach it. */
export const ITEM_HOVER = 0.6;
/** Reach, centre to centre, at which an on-foot body picks an item up. */
export const ITEM_COLLECT_RADIUS = 1.2;

/**
 * The first item close enough to a body whose centre is at (x, centreY, z) to be picked up,
 * by its index in `items`, or -1. Measured in three dimensions: walking under an item on a
 * roof, or past one at the foot of the wall the ball is climbing, does not reach it.
 */
export function itemInReach(items: readonly PlacedItem[], x: number, centreY: number, z: number): number {
  const reachSq = ITEM_COLLECT_RADIUS * ITEM_COLLECT_RADIUS;
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const dx = item.x - x;
    const dy = item.y + ITEM_HOVER - centreY;
    const dz = item.z - z;
    if (dx * dx + dy * dy + dz * dz <= reachSq) return index;
  }
  return -1;
}

/** Inside the outer ring and out of every courtyard: a point in a courtyard is on the
 * ground, between walls. */
function insideFootprint(point: LocalPoint, rings: LocalPoint[][]): boolean {
  if (!pointInRing(point, rings[0])) return false;
  for (let ring = 1; ring < rings.length; ring += 1) {
    if (pointInRing(point, rings[ring])) return false;
  }
  return true;
}

function solidRoofAt(building: WorldBuilding, terrain: readonly TerrainClearance[] | TerrainIndex, point: LocalPoint): number | 'unreachable' {
  const descriptor = buildingColliderDescriptor(building, terrain);
  // Over a sharp corner the walls are cut back from, there is no roof to stand on.
  if (!descriptor || !descriptorCovers(descriptor, point)) return 'unreachable';
  const box = descriptor.boxes[0];
  const eaves = box.y + box.halfHeight;
  const pitched = descriptor.roof ? roofSurfaceHeight(descriptor.roof, point.x, point.z) : null;
  return pitched ?? eaves;
}
