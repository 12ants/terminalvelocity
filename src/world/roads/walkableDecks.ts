/**
 * Which raised streets are walked on: the rule for a pavement on a bridge.
 *
 * - **By the kind of road** (pavements.ts's takesDeckSidewalk): a street is walked across, a
 *   motorway, a trunk road, a slip road and a driveway are not. Those have a railing and no
 *   pavement, on the ground or off it.
 * - **By the whole bridge, not by the piece.** A bridge is mapped as several ways, the ramp up
 *   to it as more, and the density that says a street has a pavement is that of the houses
 *   round each: over water there are none. Asked piece by piece, a pavement ran up a ramp and
 *   stopped where the bridge began, or began half way across it. So every raised stretch that
 *   carries on end to end into the next has one if any of them does.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';

/** Two stretches whose ends are this near are one bridge going on, metres. */
const JOINED = 0.75;

export interface RaisedStretch {
  road: WorldRoad;
  points: LocalPoint[];
}

/** Those of `stretches` that have a pavement, by road: `walked` says which kinds of road are
 * walked on and `builtUp` whether houses stand along a stretch. */
export function walkableStretches(
  stretches: readonly RaisedStretch[],
  walked: (road: WorldRoad) => boolean,
  builtUp: (points: readonly LocalPoint[]) => boolean,
): Map<WorldRoad, LocalPoint[][]> {
  const kept = stretches.filter(({ road, points }) => points.length >= 2 && walked(road));
  const parent = kept.map((_, index) => index);
  const bridgeOf = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]];
    return index;
  };
  // Ends filed by a cell JOINED across, asked with the cells round it.
  const ends = new Map<string, Array<{ index: number; point: LocalPoint }>>();
  kept.forEach(({ points }, index) => {
    for (const point of [points[0], points[points.length - 1]]) {
      const cx = Math.floor(point.x / JOINED);
      const cz = Math.floor(point.z / JOINED);
      for (let dx = -1; dx <= 1; dx += 1) {
        for (let dz = -1; dz <= 1; dz += 1) {
          for (const other of ends.get(`${cx + dx},${cz + dz}`) ?? []) {
            if (Math.hypot(other.point.x - point.x, other.point.z - point.z) <= JOINED) parent[bridgeOf(index)] = bridgeOf(other.index);
          }
        }
      }
      const key = `${cx},${cz}`;
      const filed = ends.get(key);
      if (filed) filed.push({ index, point });
      else ends.set(key, [{ index, point }]);
    }
  });
  const paved = new Set<number>();
  kept.forEach(({ points }, index) => { if (!paved.has(bridgeOf(index)) && builtUp(points)) paved.add(bridgeOf(index)); });
  const out = new Map<WorldRoad, LocalPoint[][]>();
  kept.forEach(({ road, points }, index) => {
    if (!paved.has(bridgeOf(index))) return;
    const known = out.get(road);
    if (known) known.push(points);
    else out.set(road, [points]);
  });
  return out;
}
