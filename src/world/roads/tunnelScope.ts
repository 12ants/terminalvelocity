/**
 * Which tunnel ways are tunnels a car drives through, as opposed to everything else
 * OpenMapTiles tags `brunnel=tunnel`.
 *
 * The tag folds together three different things. A road tunnel under a hill or a street
 * is one. A footpath or cycle underpass is another, and stays hidden (the scope of this
 * world's tunnels is roads only). The third is the archway through a building into its
 * courtyard (`tunnel=building_passage`) and the ramp down into a garage under a building:
 * on the shipped tiles 86 of 125 `service` tunnel pieces and 50 of 69 `minor` ones lie
 * mostly under a building footprint, at a median of 18 to 24 m. Dug six metres down like a
 * real tunnel, every courtyard arch in Södermalm would become a cutting in front of a
 * wall, so those are told apart here and left as they were.
 */
import { getRoadFamily } from './roadStyle';
import type { WorldRoad } from '@/world/types';

/** A passage is a short way: an archway is a building deep, a garage ramp a little more.
 * Anything longer under buildings is a road tunnel with housing built over it. */
export const PASSAGE_MAX_LENGTH = 60;
/** How much of a way's length must lie under buildings for it to be a passage. */
export const PASSAGE_BUILDING_FRACTION = 0.5;
/** Spacing of the points a way is tested at, metres. */
const SAMPLE_STEP = 2;

/** Classes that are never an archway or a garage ramp, wherever they run: the city has
 * motorways under whole blocks (Hagastaden over the E4), and they are tunnels. */
const NEVER_PASSAGE = new Set(['motorway', 'trunk']);

function wayLength(road: WorldRoad): number {
  let length = 0;
  for (let index = 1; index < road.points.length; index += 1) {
    const a = road.points[index - 1];
    const b = road.points[index];
    length += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return length;
}

export function isBuildingPassage(road: WorldRoad, insideBuilding: (x: number, z: number) => boolean): boolean {
  if (NEVER_PASSAGE.has(road.kind)) return false;
  const length = wayLength(road);
  if (!(length > 0) || length > PASSAGE_MAX_LENGTH) return false;
  let covered = 0;
  for (let index = 1; index < road.points.length; index += 1) {
    const a = road.points[index - 1];
    const b = road.points[index];
    const segment = Math.hypot(b.x - a.x, b.z - a.z);
    const steps = Math.max(1, Math.ceil(segment / SAMPLE_STEP));
    for (let step = 0; step < steps; step += 1) {
      // The middle of each piece, so a piece is counted under a building by where most of
      // it lies rather than by one of its ends.
      const t = (step + 0.5) / steps;
      if (insideBuilding(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t)) covered += segment / steps;
    }
  }
  return covered >= length * PASSAGE_BUILDING_FRACTION;
}

export function drivableTunnelIds(roads: readonly WorldRoad[], insideBuilding: (x: number, z: number) => boolean): Set<string> {
  const ids = new Set<string>();
  for (const road of roads) {
    if (road.structure !== 'tunnel' || road.points.length < 2) continue;
    if (getRoadFamily(road.kind) === 'path') continue;
    if (isBuildingPassage(road, insideBuilding)) continue;
    ids.add(road.id);
  }
  return ids;
}
