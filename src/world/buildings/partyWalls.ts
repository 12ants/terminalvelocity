/**
 * Which walls of a footprint stand against a neighbour: the shared wall of a terrace, the
 * brandvägg between two blocks of the stone city. OSM traces adjoining buildings along
 * one shared edge, so each of them gets a facade wall there, inside the other.
 *
 * Nothing used to know. The door's fallback is the widest wall, which in a terrace is
 * often the one shared with the next house, so the door was drawn inside the neighbour.
 * A shopfront could land there as well, and a storefront POI could hang its sign on it.
 * Above a lower neighbour such a wall stands in view, and the real one is blank. It
 * showed a grid of windows.
 */
import { pointInRing } from '@/world/geo';
import { forEachBuildingNear } from '@/world/roads/roadClearance';
import type { LocalPoint, WorldBuilding } from '@/world/types';

/** How far either side of the wall line the probes stand. Wider than the few
 * centimetres two traced edges of one shared wall disagree by, and narrower than any
 * passage or light well between two buildings. */
const PARTY_WALL_PROBE = 0.4;
/** Where along the wall the probes stand. The ends are left out: there a probe can fall
 * past a neighbour that meets the wall only at the corner. */
const SAMPLE_POSITIONS = [0.15, 0.32, 0.5, 0.68, 0.85] as const;
/** Samples that have to find a neighbour for the wall to count as shared. A neighbour
 * that covers a third of a long wall leaves most of it in view, with its windows. */
const SHARED_SAMPLES = 3;

export interface PartyWallEdge {
  start: LocalPoint;
  end: LocalPoint;
  /** Outward unit normal. */
  outwardX: number;
  outwardZ: number;
}

function insideFootprint(point: LocalPoint, building: WorldBuilding): boolean {
  const outer = building.rings[0];
  if (!outer || outer.length < 3 || !pointInRing(point, outer)) return false;
  for (let index = 1; index < building.rings.length; index += 1) {
    if (pointInRing(point, building.rings[index])) return false;
  }
  return true;
}

/**
 * For each edge, whether a neighbour's footprint lies against its outside. A neighbour
 * counts only where it holds the point just outside the wall and not the one just inside
 * it. That is a building beside this one, not one overlapping it: a duplicate footprint
 * or a building part traced over the whole would otherwise blank every wall.
 */
export function sharedWalls(
  edges: readonly PartyWallEdge[],
  building: WorldBuilding,
  buildings: WorldBuilding[],
): boolean[] {
  const outside = { x: 0, z: 0 };
  const inside = { x: 0, z: 0 };
  const box = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  let hit = false;
  const visit = (candidate: WorldBuilding) => {
    if (hit || candidate.id === building.id) return;
    if (insideFootprint(outside, candidate) && !insideFootprint(inside, candidate)) hit = true;
  };
  return edges.map((edge) => {
    let shared = 0;
    for (let index = 0; index < SAMPLE_POSITIONS.length; index += 1) {
      const t = SAMPLE_POSITIONS[index];
      const x = edge.start.x + (edge.end.x - edge.start.x) * t;
      const z = edge.start.z + (edge.end.z - edge.start.z) * t;
      outside.x = x + edge.outwardX * PARTY_WALL_PROBE;
      outside.z = z + edge.outwardZ * PARTY_WALL_PROBE;
      inside.x = x - edge.outwardX * PARTY_WALL_PROBE;
      inside.z = z - edge.outwardZ * PARTY_WALL_PROBE;
      box.minX = box.maxX = outside.x;
      box.minZ = box.maxZ = outside.z;
      hit = false;
      forEachBuildingNear(box, buildings, visit);
      if (hit) shared += 1;
      // Settled either way: no need to probe the rest.
      if (shared >= SHARED_SAMPLES || shared + SAMPLE_POSITIONS.length - 1 - index < SHARED_SAMPLES) break;
    }
    return shared >= SHARED_SAMPLES;
  });
}
