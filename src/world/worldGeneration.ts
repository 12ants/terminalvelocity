/**
 * The player's say in what the world is generated from: how many of the mapped buildings
 * stand and how tall, which roads are laid and how wide, how thick the trees grow.
 *
 * Applied to each map snapshot before anything is built from it, so the renderer, the
 * colliders, the props along the roads and the street names all agree: a building left
 * out is not an invisible wall, and a road left out grows no lamps. The defaults leave out
 * the walking paths, the cycleways and the tunnels: they cost a phone more than they show.
 * With everything the map has asked for, the snapshot is passed through untouched, the same
 * object.
 *
 * Every choice is stable: a building's place in the order it is dropped in, a tree's
 * chance, come from its own id, so the same setting gives the same city on every load and
 * every streamed snapshot, and raising a setting only adds to what was there.
 */
import { takeShips } from './mappedShips';
import { polygonArea } from './orientedRect';
import { isInsideAnyBuilding } from './roads/roadClearance';
import { baseRoadKind } from './roads/roadStyle';
import { drivableTunnelIds } from './roads/tunnelScope';
import { MAX_TREE_DENSITY_SCALE } from './terrain/vegetation';
import type { WorldBuilding, WorldData } from './types';

/** Which roads are laid: every one mapped; every one but the footpaths and tracks; or
 * only the main roads, tertiary and up. */
export type RoadNetwork = 'all' | 'streets' | 'main';

export interface WorldGeneration {
  /** Share of the mapped buildings that stand, 0 to 1. The smallest go first. */
  buildings: number;
  /** Every building's height, as a multiple of its mapped one. */
  buildingHeight: number;
  roads: RoadNetwork;
  /** Every road's width, as a multiple of its class's. */
  roadWidth: number;
  /** Tree density, as a multiple of the land use's own: 0 for none. */
  trees: number;
  /** Whether mapped cycleways are laid. Off by default: Stockholm maps one beside most
   * streets, and drawn they doubled every street with a strip of its own. */
  cycleways: boolean;
  /** Whether the road and rail tunnels are there, with the cuttings down to them. Off by
   * default. Without them a road or a line ends where it would have gone under. */
  tunnels: boolean;
}

export const DEFAULT_WORLD_GENERATION: WorldGeneration = {
  buildings: 1, buildingHeight: 1, roads: 'streets', roadWidth: 1, trees: 1, cycleways: false, tunnels: false,
};

/** The bounds of each setting, for a stored value from an older build or a hand edit. */
const WORLD_GENERATION_RANGES = {
  buildings: { min: 0, max: 1 },
  buildingHeight: { min: 0.5, max: 2 },
  roadWidth: { min: 0.75, max: 1.5 },
  trees: { min: 0, max: MAX_TREE_DENSITY_SCALE },
} as const;

const ROAD_NETWORKS: readonly RoadNetwork[] = ['all', 'streets', 'main'];
const MAIN_ROADS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
/** Ways for feet, bikes and tractors. Piers are not among them: a pier is the walkway out
 * over the water, a structure more than a road, and stays under every setting. */
const PATHS = new Set(['path', 'track', 'footway', 'cycleway', 'bridleway', 'steps']);
/** The ways a street is crossed by on foot. What planRoadCrossings needs of the paths that
 * are not laid: without them no street had a zebra crossing. Not the cycleways, tracks or
 * steps. */
export const CROSSED_ON_FOOT: ReadonlySet<string> = new Set(['footway', 'path', 'pedestrian']);
/** No building is made shorter than this by the height setting: a storey. */
const MIN_BUILDING_HEIGHT = 3;
/** The footprint, in square metres, of a building that is dropped in the same order as any
 * other; smaller ones go sooner, larger ones later. About a detached house. */
const TYPICAL_FOOTPRINT = 200;

function clamp(value: unknown, range: { min: number; max: number }, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(range.max, Math.max(range.min, value));
}

export function normalizeWorldGeneration(raw: unknown): WorldGeneration {
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_WORLD_GENERATION };
  const input = raw as Record<string, unknown>;
  return {
    buildings: clamp(input.buildings, WORLD_GENERATION_RANGES.buildings, DEFAULT_WORLD_GENERATION.buildings),
    buildingHeight: clamp(input.buildingHeight, WORLD_GENERATION_RANGES.buildingHeight, DEFAULT_WORLD_GENERATION.buildingHeight),
    roads: ROAD_NETWORKS.includes(input.roads as RoadNetwork) ? input.roads as RoadNetwork : DEFAULT_WORLD_GENERATION.roads,
    roadWidth: clamp(input.roadWidth, WORLD_GENERATION_RANGES.roadWidth, DEFAULT_WORLD_GENERATION.roadWidth),
    trees: clamp(input.trees, WORLD_GENERATION_RANGES.trees, DEFAULT_WORLD_GENERATION.trees),
    cycleways: typeof input.cycleways === 'boolean' ? input.cycleways : DEFAULT_WORLD_GENERATION.cycleways,
    tunnels: typeof input.tunnels === 'boolean' ? input.tunnels : DEFAULT_WORLD_GENERATION.tunnels,
  };
}

export function sameWorldGeneration(a: WorldGeneration, b: WorldGeneration): boolean {
  return a.buildings === b.buildings && a.buildingHeight === b.buildingHeight && a.roads === b.roads
    && a.roadWidth === b.roadWidth && a.trees === b.trees && a.cycleways === b.cycleways
    && a.tunnels === b.tunnels;
}

/** A stable number in [0, 1) for an id. FNV-1a, with a final mix so that ids differing
 * only in their last character do not land a few multiplies apart. */
function unit(id: string, salt: string): number {
  let hash = 2166136261;
  const key = `${salt}:${id}`;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d);
  hash ^= hash >>> 12;
  return (hash >>> 0) / 0x1_0000_0000;
}

/**
 * Where a building falls in the order they are dropped, in [0, 1): it stands while this is
 * under the buildings setting. A random draw raised to a power that grows with its
 * footprint, so sheds and kiosks go first and the blocks that make a street a street go
 * last, without the order needing the rest of the snapshot to work out.
 */
export function buildingRank(building: WorldBuilding): number {
  const area = building.rings[0] && building.rings[0].length >= 3 ? polygonArea(building.rings[0]) : 0;
  const weight = Math.min(3, Math.max(0.4, Math.sqrt(area / TYPICAL_FOOTPRINT)));
  return unit(building.id, 'building') ** weight;
}

export function roadIsLaid(kind: string, network: RoadNetwork, cycleways = true): boolean {
  const base = baseRoadKind(kind);
  if (base === 'cycleway' && !cycleways) return false;
  if (network === 'all' || base === 'pier') return true;
  if (network === 'main') return MAIN_ROADS.has(base);
  return !PATHS.has(base);
}

export function applyWorldGeneration(data: WorldData, generation: WorldGeneration): WorldData {
  const job = applyWorldGenerationJob(data, generation);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `applyWorldGeneration` in slices, one for each walk over all of the roads. */
export function* applyWorldGenerationJob(mapped: WorldData, generation: WorldGeneration): Generator<void, WorldData, void> {
  const { buildings: standing, ships } = takeShips(mapped.buildings, mapped.water);
  const data = ships.length ? { ...mapped, buildings: standing, ships } : mapped;
  yield;
  const { buildings: share, buildingHeight, roads: network, roadWidth, trees, cycleways } = generation;
  const kept = data.roads.filter((road) => roadIsLaid(road.kind, network, cycleways));
  yield;
  const hiddenWalks = data.roads.filter((road) => CROSSED_ON_FOOT.has(road.kind) && !roadIsLaid(road.kind, network));
  yield;
  // The archways into courtyards are tagged as tunnels too. They stay, for the traffic.
  const tunnels = generation.tunnels || !kept.some((road) => road.structure === 'tunnel') ? null
    : drivableTunnelIds(kept, (x, z) => isInsideAnyBuilding(x, z, data.buildings));
  yield;
  const railways = generation.tunnels ? data.railways : data.railways?.filter((rail) => rail.structure !== 'tunnel');
  if (kept.length === data.roads.length && !tunnels?.size && railways?.length === data.railways?.length
    && share >= 1 && buildingHeight === 1 && roadWidth === 1 && trees === 1) return data;
  // A place's building stays whatever the settings: it is the place, drawn by its layer.
  // The same array where none changes, for the indexes kept by it.
  const buildings = share >= 1 && buildingHeight === 1 ? data.buildings : data.buildings
    .filter((building) => building.place || share >= 1 || buildingRank(building) < share)
    .map((building) => {
      if (buildingHeight === 1 || building.place) return building;
      const levels = building.appearance?.levels;
      return {
        ...building,
        height: Math.max(MIN_BUILDING_HEIGHT, building.height * buildingHeight),
        // Kept in step, or the facades draw the mapped storeys up a taller wall.
        ...(levels ? { appearance: { ...building.appearance, levels: Math.max(1, Math.round(levels * buildingHeight)) } } : {}),
      };
    });
  const roads = kept
    .filter((road) => !tunnels?.has(road.id))
    .map((road) => (roadWidth === 1 ? road : { ...road, width: road.width * roadWidth }));
  const parks = trees === 1 ? data.parks : data.parks.map((area) => ({
    ...area,
    treeDensity: Math.min(MAX_TREE_DENSITY_SCALE, Math.max(0, (area.treeDensity ?? 1) * trees)),
  }));
  // A surveyed tree stays or goes; there is no planting more of one.
  const objects = trees >= 1 ? data.objects
    : data.objects.filter((object) => object.kind !== 'tree' || unit(object.id, 'tree') < trees);
  return {
    ...data, buildings, roads, parks, objects,
    ...(railways ? { railways } : {}),
    ...(hiddenWalks.length ? { hiddenWalks } : {}),
  };
}
