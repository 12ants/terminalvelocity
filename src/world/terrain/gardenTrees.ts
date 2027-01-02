/**
 * Trees in the gardens of small houses. The map says "residential" of a suburb and no more, and
 * the scatter plants nothing on that, since the same word covers inner-city blocks: every villa
 * in the world stood on a bare lawn.
 *
 * So gardens are found by their houses instead: a footprint the size of a family house, low
 * enough to be one, has a few spots round its walls, each rolled from where the house is. A row
 * of houses or a yard between tall ones has no room and gets none. Like the street trees these
 * join the scattered ones, and are asked for after them.
 */
import { boundsOfPoints } from '@/world/spatialGrid';
import { currentRegion } from '@/world/region';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import type { LocalPoint, WorldBuilding, WorldData, WorldRoad } from '@/world/types';
import { formFrom, REGIONAL_TREES } from './regionalTrees';
import { CROWN_SPREAD, hashed, type TreeKind, type TreePlacement } from './vegetation';

/** What a family house covers, and no more than two storeys and a roof. Under it is a shed,
 * whose house has asked already. */
const HOUSE_AREA = [45, 320] as const;
const HOUSE_MAX_HEIGHT = 10;

/** Spots tried round a house, and how likely each is to be planted where there is room. */
const SPOTS = 9;
const SPOT_SHARE = 0.6;
/** From the house's walls, or the corner of the box round them, to the trunk. */
const OUT = [3.2, 10] as const;

/** From the trunk to any wall, the house's own or a neighbour's; a crown may reach over a roof's
 * edge but a trunk is never planted against the house. */
const WALL_CLEARANCE = 2.4;
const ROAD_CLEARANCE = 1.6;
/** Between two trees of one garden, and of its neighbour's. */
const APART = 4.5;

/** Most garden trees are fruit trees and young birches; one in three is as old as the house. */
const OLD_SHARE = 0.35;
const SMALL_HEIGHT = [3.2, 6] as const;
const OLD_HEIGHT = [8, 13] as const;
/** Least height of a palm, a cypress or a pine: a low one is a toy. */
const FORMED_MIN_HEIGHT = 6;

const HOUSES_PER_YIELD = 12;
const TURNED_DOWN_PER_HOUSE = 40;

interface GardenTreeOptions {
  limit: number;
  groundHeight: (point: LocalPoint) => number;
  focus: { x: number; z: number; radius: number };
  /** Everything paved, paths and squares' ways included. */
  paved: WorldRoad[];
  water: WorldData['water'];
  /** The trees already planted, which these keep off. */
  trees: readonly TreePlacement[];
}

const between = ([low, high]: readonly [number, number], share: number) => low + (high - low) * share;

function areaOf(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) twice += ring[j].x * ring[i].z - ring[i].x * ring[j].z;
  return Math.abs(twice) / 2;
}

function isHouse(building: WorldBuilding): boolean {
  if (building.height > HOUSE_MAX_HEIGHT || building.minHeight || building.place || building.spire) return false;
  const ring = building.rings[0];
  if (!ring || ring.length < 3) return false;
  const area = areaOf(ring);
  return area >= HOUSE_AREA[0] && area <= HOUSE_AREA[1];
}

/** Trunks by the cell they stand in, a cell as wide as two trunks must be apart. */
class Trunks {
  private readonly cells = new Map<number, LocalPoint[]>();

  private static key(column: number, row: number): number {
    return (row + 0x100000) * 0x200000 + column + 0x100000;
  }

  add(point: LocalPoint): void {
    const key = Trunks.key(Math.floor(point.x / APART), Math.floor(point.z / APART));
    const cell = this.cells.get(key);
    if (cell) cell.push(point);
    else this.cells.set(key, [point]);
  }

  near(x: number, z: number): boolean {
    const column = Math.floor(x / APART);
    const row = Math.floor(z / APART);
    for (let r = row - 1; r <= row + 1; r += 1) {
      for (let c = column - 1; c <= column + 1; c += 1) {
        if (this.cells.get(Trunks.key(c, r))?.some((at) => (at.x - x) ** 2 + (at.z - z) ** 2 < APART * APART)) return true;
      }
    }
    return false;
  }
}

const nearWall = (x: number, z: number, buildings: WorldBuilding[]): boolean =>
  [[0, 0], [WALL_CLEARANCE, 0], [-WALL_CLEARANCE, 0], [0, WALL_CLEARANCE], [0, -WALL_CLEARANCE]]
    .some(([dx, dz]) => isInsideAnyBuilding(x + dx, z + dz, buildings));

export function* gardenTrees(buildings: WorldBuilding[], options: GardenTreeOptions): Generator<void, TreePlacement[]> {
  const { limit, groundHeight, focus, paved, water } = options;
  const grows = REGIONAL_TREES[currentRegion()];
  const planted: TreePlacement[] = [];
  if (!(grows.gardenScale > 0) || limit <= 0) return planted;

  const trunks = new Trunks();
  for (const tree of options.trees) trunks.add(tree);
  yield;

  let asked = 0;
  for (const house of buildings) {
    // A shed turned down costs next to nothing, a garden several looks at the grids.
    asked += 1;
    if (asked >= HOUSES_PER_YIELD * TURNED_DOWN_PER_HOUSE) {
      asked = 0;
      yield;
    }
    if (!isHouse(house)) continue;
    const box = boundsOfPoints(house.rings[0]);
    if (!box) continue;
    const midX = (box.minX + box.maxX) / 2;
    const midZ = (box.minZ + box.maxZ) / 2;
    if ((midX - focus.x) ** 2 + (midZ - focus.z) ** 2 > focus.radius * focus.radius) continue;
    asked += TURNED_DOWN_PER_HOUSE;
    // By where it stands, not its id: two tiles that share a house name it apart.
    const column = Math.round(midX);
    const row = Math.round(midZ);
    const roll = (spot: number, salt: number) => hashed(`garden${salt}`, column * 8 + spot, row);
    for (let spot = 0; spot < SPOTS; spot += 1) {
      if (roll(spot, 1) >= SPOT_SHARE * grows.gardenScale) continue;
      const angle = ((spot + roll(spot, 2)) / SPOTS) * Math.PI * 2;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      // To the edge of the box round the house along this bearing, and on into the garden.
      const edge = Math.min((box.maxX - box.minX) / 2 / Math.max(1e-6, Math.abs(cos)), (box.maxZ - box.minZ) / 2 / Math.max(1e-6, Math.abs(sin)));
      const out = edge + between(OUT, roll(spot, 3));
      const x = midX + cos * out;
      const z = midZ + sin * out;
      if (trunks.near(x, z) || isPointOnAnyRoad(x, z, paved, ROAD_CLEARANCE) || nearWall(x, z, buildings) || isInAnyWater(x, z, water)) continue;
      const kind: TreeKind = roll(spot, 4) < 0.3 * grows.coniferScale ? 'needleleaf' : 'broadleaf';
      const mixed = formFrom(kind === 'needleleaf' ? grows.conifers : grows.broadleaves, roll(spot, 5));
      const old = roll(spot, 6) < OLD_SHARE;
      const grown = between(old ? OLD_HEIGHT : SMALL_HEIGHT, roll(spot, 7));
      const height = mixed === 'broadleaf' ? grown : Math.max(FORMED_MIN_HEIGHT, grown);
      planted.push({
        x, z, y: groundHeight({ x, z }), kind, form: mixed, height,
        radius: height * CROWN_SPREAD[mixed] * (0.85 + 0.35 * roll(spot, 8)),
        yaw: roll(spot, 9) * Math.PI * 2,
        tint: roll(spot, 10),
        // Drawn as a wood's are, in a dozen triangles and off the shadow map. In full, a
        // suburb's fruit trees put half as many triangles again into every frame.
        ...(old ? {} : { stand: true }),
      });
      trunks.add({ x, z });
      if (planted.length >= limit) return planted;
    }
  }
  return planted;
}
