/**
 * Trees along city streets, where the map has none. The tiles carry no street trees at all,
 * and away from Stockholm a city centre without them was stone from wall to wall.
 *
 * A street is lined whole or not at all, by a roll on its id, at the region's share
 * (regionalTrees.ts). Its trees stand in the pavement just behind the kerb, at an even pace,
 * and only where there is a building behind them and room for a crown in front of it. What
 * comes out joins the scattered trees, so lamps, signals and doors have already been given
 * their places when it asks for its own.
 */
import { boundsOfPoints } from '@/world/spatialGrid';
import { isInAnyWater, isInsideAnyBuilding, isPointOnAnyRoad } from '@/world/roads/roadClearance';
import { currentRegion } from '@/world/region';
import type { LocalPoint, WorldBuilding, WorldData, WorldRoad } from '@/world/types';
import { formFrom, REGIONAL_TREES } from './regionalTrees';
import { CROWN_SPREAD, hashed, type TreePlacement } from './vegetation';

const LINED_KINDS: ReadonlySet<string> = new Set(['primary', 'secondary', 'tertiary', 'street']);
/** Main streets are lined oftener than side streets. */
const SIDE_STREET_SHARE = 0.5;
const MAIN_KINDS: ReadonlySet<string> = new Set(['primary', 'secondary', 'tertiary']);

const SPACING = 13;
/** From the carriageway's edge to the trunk: over the kerb, short of the walker. */
const KERB_TO_TRUNK = 0.9;
/** Least a trunk stands off every carriageway, its own and a side street's. */
const ROAD_CLEARANCE = 0.7;
/** Room from the trunk to a wall. */
const WALL_CLEARANCE = 2.2;
/** How far behind the kerb a building still makes it a city street. */
const FRONTAGE_REACH = [6, 11, 17] as const;
const TREES_PER_YIELD = 24;

const clearOfWalls = (x: number, z: number, buildings: WorldBuilding[]): boolean =>
  ![[0, 0], [WALL_CLEARANCE, 0], [-WALL_CLEARANCE, 0], [0, WALL_CLEARANCE], [0, -WALL_CLEARANCE]]
    .some(([dx, dz]) => isInsideAnyBuilding(x + dx, z + dz, buildings));

interface StreetTreeOptions {
  limit: number;
  groundHeight: (point: LocalPoint) => number;
  focus: { x: number; z: number; radius: number };
  buildings: WorldBuilding[];
  /** Everything paved, paths and squares' ways included: no trunk stands in any of it. */
  paved: WorldRoad[];
  water: WorldData['water'];
}

export function* streetTrees(roads: readonly WorldRoad[], options: StreetTreeOptions): Generator<void, TreePlacement[]> {
  const { limit, groundHeight, focus, buildings, paved, water } = options;
  const grows = REGIONAL_TREES[currentRegion()];
  const trees: TreePlacement[] = [];
  if (!(grows.linedStreets > 0) || !buildings.length) return trees;
  let asked = 0;
  for (const road of roads) {
    if (trees.length >= limit) break;
    if (!LINED_KINDS.has(road.kind) || road.ramp || (road.structure ?? 'ground') !== 'ground') continue;
    const share = grows.linedStreets * (MAIN_KINDS.has(road.kind) ? 1 : SIDE_STREET_SHARE);
    if (hashed(road.id, 41, 0) >= share) continue;
    const bounds = boundsOfPoints(road.points);
    if (!bounds || bounds.minX > focus.x + focus.radius || bounds.maxX < focus.x - focus.radius
      || bounds.minZ > focus.z + focus.radius || bounds.maxZ < focus.z - focus.radius) continue;
    const offset = road.width / 2 + KERB_TO_TRUNK;
    let travelled = 0;
    let next = SPACING / 2;
    for (let i = 1; i < road.points.length; i += 1) {
      const a = road.points[i - 1];
      const b = road.points[i];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(length > 0)) continue;
      const alongX = (b.x - a.x) / length;
      const alongZ = (b.z - a.z) / length;
      for (; next <= travelled + length; next += SPACING) {
        for (const side of [-1, 1]) {
          asked += 1;
          if (asked % TREES_PER_YIELD === 0) yield;
          const outX = -alongZ * side;
          const outZ = alongX * side;
          const x = a.x + alongX * (next - travelled) + outX * offset;
          const z = a.z + alongZ * (next - travelled) + outZ * offset;
          if (Math.hypot(x - focus.x, z - focus.z) > focus.radius) continue;
          if (isPointOnAnyRoad(x, z, paved, ROAD_CLEARANCE) || !clearOfWalls(x, z, buildings)) continue;
          if (!FRONTAGE_REACH.some((reach) => isInsideAnyBuilding(x + outX * reach, z + outZ * reach, buildings))) continue;
          if (isInAnyWater(x, z, water)) continue;
          const spot = Math.round(next / SPACING) * side;
          const form = formFrom(grows.streetBroadleaves, hashed(road.id, 42, 0));
          const height = 7 + 3 * hashed(road.id, 43, spot);
          trees.push({
            x, z, y: groundHeight({ x, z }),
            kind: 'broadleaf', form, height,
            // Pruned: narrower than the same tree in a park.
            radius: height * CROWN_SPREAD[form] * 0.8,
            yaw: hashed(road.id, 44, spot) * Math.PI * 2,
            tint: hashed(road.id, 45, spot),
          });
        }
      }
      travelled += length;
    }
  }
  return trees.length > limit ? trees.slice(0, limit) : trees;
}
