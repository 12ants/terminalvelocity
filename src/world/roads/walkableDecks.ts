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
 * - **By both its carriageways.** The two halves of a divided road share no node, and houses on
 *   the one side gave the one a pavement and the other, eleven metres away over the same water,
 *   none (Vikdal).
 * - **The whole way or not at all.** A street's deck that runs on as a trunk road or a slip
 *   road has nowhere for its pavement to go on to: at Tegelbacken it was forty metres of one,
 *   begun and ended square in the air. So a stretch that only such a road carries on from has
 *   none, and neither has the one before it, back to where another street with a pavement
 *   leaves or the bridge is on the ground.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';
import { PointNodes } from './pointNodes';

/** Two stretches whose ends are this near are one bridge going on, metres. */
const JOINED = 0.75;
/** The most between the middles of the two carriageways of one bridge, metres. */
const OTHER_HALF = 20;

/** The middle of a stretch and the way it is driven there. */
function middleOf({ road, points }: RaisedStretch): { x: number; z: number; dx: number; dz: number } {
  const at = Math.max(1, points.length >> 1);
  const a = points[at - 1];
  const b = points[at];
  const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2, dx: ((b.x - a.x) / length) * (road.oneway ?? 0), dz: ((b.z - a.z) / length) * (road.oneway ?? 0) };
}

/** Whether one-way `stretch` is driven past `middle` the other way, near by. */
function isOtherHalf({ road, points }: RaisedStretch, middle: { x: number; z: number; dx: number; dz: number }): boolean {
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const dx = points[index].x - a.x;
    const dz = points[index].z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6 || ((dx * middle.dx + dz * middle.dz) / length) * road.oneway! > -0.8) continue;
    const t = Math.max(0, Math.min(1, ((middle.x - a.x) * dx + (middle.z - a.z) * dz) / (length * length)));
    if (Math.hypot(a.x + dx * t - middle.x, a.z + dz * t - middle.z) <= OTHER_HALF) return true;
  }
  return false;
}

export interface RaisedStretch {
  road: WorldRoad;
  points: LocalPoint[];
}

/** Those of `stretches` that are walked and lead on, at either end, to the ground (`landed`:
 * where a street runs up onto a stretch) or to another that does. */
function leadingOn(stretches: readonly RaisedStretch[], walked: (road: WorldRoad) => boolean, landed: readonly LocalPoint[]): RaisedStretch[] {
  const nodes = new PointNodes<{ through: number[]; onGround: boolean }>(JOINED);
  const nodeAt = (point: LocalPoint) => nodes.ensure(point, () => ({ through: [], onGround: false }));
  for (const point of landed) nodeAt(point).onGround = true;
  // Every point, not the ends alone: a street can end on the middle of a trunk road's deck.
  stretches.forEach(({ points }, index) => {
    for (const point of points) {
      const { through } = nodeAt(point);
      if (through[through.length - 1] !== index) through.push(index);
    }
  });
  const leads = stretches.map(({ road }) => walked(road));
  for (let found = true; found;) {
    found = false;
    stretches.forEach(({ points }, index) => {
      if (!leads[index]) return;
      const stops = [points[0], points[points.length - 1]].some((end) => {
        const { through, onGround } = nodes.at(end)!;
        // With nothing at all beyond it, it is the edge of what is loaded.
        return !onGround && through.some((other) => other !== index) && !through.some((other) => other !== index && leads[other]);
      });
      if (!stops) return;
      leads[index] = false;
      found = true;
    });
  }
  return stretches.filter((_, index) => leads[index]);
}

/** Those of `stretches` that have a pavement, by road: `walked` says which kinds of road are
 * walked on, `builtUp` whether houses stand along a stretch, and `landed` is where a street on
 * the ground runs up onto one. */
export function walkableStretches(
  stretches: readonly RaisedStretch[],
  walked: (road: WorldRoad) => boolean,
  builtUp: (points: readonly LocalPoint[]) => boolean,
  landed: readonly LocalPoint[] = [],
): Map<WorldRoad, LocalPoint[][]> {
  const kept = leadingOn(stretches.filter(({ points }) => points.length >= 2), walked, landed);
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
  const oneWay = kept.map((stretch, index) => ({ stretch, index })).filter(({ stretch }) => stretch.road.oneway);
  for (let grew = true; grew;) {
    grew = false;
    for (const { stretch, index } of oneWay) {
      if (paved.has(bridgeOf(index))) continue;
      const middle = middleOf(stretch);
      if (!oneWay.some((other) => paved.has(bridgeOf(other.index)) && isOtherHalf(other.stretch, middle))) continue;
      paved.add(bridgeOf(index));
      grew = true;
    }
  }
  const out = new Map<WorldRoad, LocalPoint[][]>();
  kept.forEach(({ road, points }, index) => {
    if (!paved.has(bridgeOf(index))) return;
    const known = out.get(road);
    if (known) known.push(points);
    else out.set(road, [points]);
  });
  return out;
}
