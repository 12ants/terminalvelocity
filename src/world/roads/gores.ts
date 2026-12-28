/**
 * The gap between two ways that part where they leave the ground, and the street they leave.
 *
 * On the ground one closing joins every road into one surface (roadSurface.ts), and on a deck
 * another joins its ways (bridgeDecks.ts); between them, where a roundabout's arm splits in
 * two as it climbs to a bridge or goes down into a cutting, neither saw the third side of the
 * gap. What was left at Nackarondellen was a hole a car's length across in the middle of the
 * lanes, bare floor in half of it and a stub of pavement in the other, and at the bridge over
 * Värmdöleden a pit of grass with a railing down either side. The rule:
 *
 *     the two ways and the street are closed together, by the rules each is closed by alone,
 *     and what that adds between the two is road.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint } from '@/world/types';
import { bufferPolylines, cleanPaths, differencePaths, fillSmallHoles, offsetPaths, polygonArea, polygonPaths, toPolygons, unionPaths, type ClipPaths, type Polygon, type SmallHole } from './polygonOps';
import { CLOSE_RADIUS, ISLAND, pointInPolygons, type SurfaceWay } from './roadSurface';
import type { TunnelPlan, TunnelWallLine } from './tunnelPlan';
import { triangulateOnGroundJob, type SurfaceTriangles } from './roadSurfaceMesh';

/** What is paved over on a deck: as on the ground, and a round one too. A small round island
 * is planted there; up here it was a well in the middle of the road with a railing round it. */
export const DECK_SCRAP: SmallHole = { ...ISLAND, roundOver: 60 };
/** A gap whose rim is within this of level, metres: each way climbs or falls a metre in ten
 * beside it. Past it the two are on their way apart, and the paving would be a bank. */
const LEVEL = 1.6;
/** Within this of a way's strip is beside it. What the closing rounds off at an outer corner
 * is beside one way and no gap. */
const BESIDE = 0.3;
const MIN_AREA = 0.3;
/** The streets a way leaves are looked for this near where it does, metres. */
export const GORE_REACH = 14;
/** How far along a cutting's roads its gaps are looked for: none is longer (ISLAND.extent). */
const ALONG = 40;

export interface GoreWay {
  line: readonly LocalPoint[];
  halfWidth: number;
}

const isStreet = ({ layer, points }: SurfaceWay) => (layer === 'carriageway' || layer === 'cobble') && points.length >= 2;

/** The nearest point of `points` to (x, z): how far along it, and how far off it. */
export function closestAlong(points: readonly LocalPoint[], x: number, z: number): { along: number; distance: number } {
  let best = { along: 0, distance: Infinity };
  let walked = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = hypot2(dx, dz);
    const t = length > 1e-9 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (length * length))) : 0;
    const distance = hypot2(x - a.x - dx * t, z - a.z - dz * t);
    if (distance < best.distance) best = { along: walked + length * t, distance };
    walked += length;
  }
  return best;
}

/** The streets of `ways` within reach of any of `ends`. */
export function streetsBeside(ways: readonly SurfaceWay[], ends: readonly LocalPoint[]): SurfaceWay[] {
  return ways.filter((way) => isStreet(way) && ends.some(({ x, z }) => closestAlong(way.points, x, z).distance <= GORE_REACH));
}

/**
 * The gaps closed between `between`, whose strips, grown by CLOSE_RADIUS, are `joined`, and
 * `lanes` closed; and the streets on the ground.
 */
export function* goresJob(
  joined: ClipPaths,
  lanes: ClipPaths,
  streets: readonly SurfaceWay[],
  between: readonly GoreWay[],
  heightAt: (x: number, z: number) => number,
): Generator<void, Polygon[], void> {
  const strips = unionPaths(streets.flatMap((way) => bufferPolylines([way.points], way.halfWidth + CLOSE_RADIUS)));
  // Their own strips and not what the ground's closing adds to them: the two ways' first metres
  // are not the ground's all across, and a stub of pavement stood in what was left between.
  const ground = unionPaths(streets.flatMap((way) => bufferPolylines([way.points], way.halfWidth)));
  yield;
  const closed = fillSmallHoles(cleanPaths(offsetPaths(unionPaths([...joined, ...strips]), -CLOSE_RADIUS)), DECK_SCRAP);
  yield;
  return toPolygons(differencePaths(closed, unionPaths([...lanes, ...ground]))).filter((polygon) => {
    if (polygonArea(polygon) < MIN_AREA) return false;
    const beside = between.filter(({ line, halfWidth }) => polygon.outer.some(({ x, z }) => closestAlong(line, x, z).distance <= halfWidth + BESIDE));
    if (beside.length < 2) return false;
    const rim = polygon.outer.map(({ x, z }) => heightAt(x, z));
    return Math.max(...rim) - Math.min(...rim) <= LEVEL;
  });
}

/** A road going down into a cutting, from where it leaves the ground. */
export interface SunkWay extends GoreWay {
  /** The road's height `along` the line. */
  heightAt(along: number): number;
}

export interface CuttingGore<T> {
  way: T;
  polygons: Polygon[];
  surface: SurfaceTriangles;
  /** Whether (x, z) is in it: no place for a wall. */
  covers(x: number, z: number): boolean;
}

/** How near a gap's own edge a wall is still in it, metres: along the kerb of a road beside it. */
const WALL_REACH = 0.6;

/**
 * The gaps between roads that go down into a cutting side by side, laid at the heights of what
 * is round them. `gradeAt` is the height of the streets on the ground.
 */
export function* cuttingGoresJob<T extends SunkWay>(
  sunk: readonly T[],
  ways: readonly SurfaceWay[],
  gradeAt: (x: number, z: number) => number,
): Generator<void, Array<CuttingGore<T>>, void> {
  const found: Array<CuttingGore<T>> = [];
  const left = new Set(sunk);
  for (const first of left) {
    left.delete(first);
    // Every one that leaves the ground beside it, and beside those.
    const group = [first];
    for (const way of group) {
      for (const other of left) {
        if (Math.hypot(other.line[0].x - way.line[0].x, other.line[0].z - way.line[0].z) > GORE_REACH + way.halfWidth + other.halfWidth) continue;
        left.delete(other);
        group.push(other);
      }
    }
    if (group.length < 2) continue;
    yield;
    const near = group.map((way) => {
      let length = 0;
      let count = 1;
      while (count < way.line.length && length < ALONG) {
        length += Math.hypot(way.line[count].x - way.line[count - 1].x, way.line[count].z - way.line[count - 1].z);
        count += 1;
      }
      return { way, line: way.line.slice(0, count), halfWidth: way.halfWidth };
    });
    const streets = streetsBeside(ways, near.map(({ line }) => line[0]));
    if (streets.length === 0) continue;
    /** Each edge's own height at it, and between them by how near each is. */
    const heightAt = (x: number, z: number) => {
      let total = 0;
      let weights = 0;
      const add = (off: number, height: number) => {
        const weight = 1 / (Math.max(0, off) + 0.05) ** 2;
        total += weight * height;
        weights += weight;
      };
      for (const { way, line, halfWidth } of near) {
        const { along, distance } = closestAlong(line, x, z);
        add(distance - halfWidth, way.heightAt(along));
      }
      let street = Infinity;
      for (const { points, halfWidth } of streets) street = Math.min(street, closestAlong(points, x, z).distance - halfWidth);
      add(street, gradeAt(x, z));
      return total / weights;
    };
    const joined = unionPaths(near.flatMap(({ line, halfWidth }) => bufferPolylines([line], halfWidth + CLOSE_RADIUS)));
    const lanes = unionPaths(near.flatMap(({ line, halfWidth }) => bufferPolylines([line], halfWidth)));
    const gores = yield* goresJob(joined, lanes, streets, near, heightAt);
    if (gores.length === 0) continue;
    // A hand's breadth in under what is round it, or the ground showed along the joint.
    const polygons = toPolygons(offsetPaths(polygonPathsOf(gores), 0.1));
    const surface = yield* triangulateOnGroundJob(polygons, { heightAt, contoursIn: () => [] });
    if (surface.indices.length) {
      const grown = toPolygons(offsetPaths(polygonPathsOf(gores), WALL_REACH));
      found.push({
        way: first,
        polygons,
        surface,
        covers: (x, z) => pointInPolygons(grown, x, z),
      });
    }
    yield;
  }
  return found;
}

/**
 * Whether (x, z) is in the lanes of a street that a road of `sunk` leaves on its way down. The
 * road is level that far (levelLandingsJob), and its cutting begins at the street's edge.
 */
export function streetsLeft(sunk: readonly SunkWay[], ways: readonly SurfaceWay[]): (x: number, z: number) => boolean {
  const streets = streetsBeside(ways, sunk.map(({ line }) => line[0])).map(({ points, halfWidth }) => {
    const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
    for (const { x, z } of points) {
      box.minX = Math.min(box.minX, x - halfWidth);
      box.maxX = Math.max(box.maxX, x + halfWidth);
      box.minZ = Math.min(box.minZ, z - halfWidth);
      box.maxZ = Math.max(box.maxZ, z + halfWidth);
    }
    return { points, halfWidth, box };
  });
  return (x, z) => streets.some(({ points, halfWidth, box }) => x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ
    && closestAlong(points, x, z).distance < halfWidth);
}

/** How far a cutting's floor is let down where a street lies over it, metres: out of sight, and
 * still there under the street's edge, which has nothing else under it. */
const UNDER_STREET = 0.5;

/**
 * A cutting's walls without what of them stands where `covers` says there is road, and its
 * floors let down there. The shoulder beside the road down lay as a slab across the lanes of
 * the roundabout at Nackarondellen, which slope to it, with a stub of wall at its end.
 */
export function clearOfRoad<P extends Pick<TunnelPlan, 'walls' | 'floors'>>(plan: P, covers: (x: number, z: number) => boolean): void {
  plan.walls = plan.walls.flatMap((wall) => {
    if (wall.kind !== 'cutting') return [wall];
    const inside = wall.points.map(({ x, z }) => covers(x, z));
    if (!inside.includes(true)) return [wall];
    const kept: TunnelWallLine[] = [];
    for (let from = 0; from < inside.length; from += 1) {
      if (inside[from]) continue;
      let to = from;
      while (to + 1 < inside.length && !inside[to + 1]) to += 1;
      if (to > from) {
        const part = <T>(values: readonly T[]) => values.slice(from, to + 1);
        kept.push({ ...wall, points: part(wall.points), floor: part(wall.floor), top: part(wall.top) });
      }
      from = to;
    }
    return kept;
  });
  plan.floors = plan.floors.map((floor) => {
    if (floor.kind !== 'cutting') return floor;
    const { points, halfWidth, roadHalfWidth, heights } = floor;
    const drops = ([-1, 1] as const).map((side) => points.map((point, index) => {
      const a = points[Math.max(0, index - 1)];
      const b = points[Math.min(points.length - 1, index + 1)];
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const off = (side * (halfWidth + roadHalfWidth)) / 2;
      // Across the road as the plan has it: +1 is to the right of the way it runs.
      return covers(point.x - ((b.z - a.z) / length) * off, point.z + ((b.x - a.x) / length) * off) ? UNDER_STREET : 0;
    }));
    return drops.some((side) => side.some((drop) => drop > 0)) ? { ...floor, heights: heights.slice(), drops: [drops[0], drops[1]] } : floor;
  });
}

/** How far outside a gap its paving can still lie over a line, metres. */
const PAINT_REACH = 0.4;

/** Whether a point is in one of `gaps`, or by its edge; undefined with none. */
export function inAnyGore(gaps: readonly Polygon[]): ((x: number, z: number) => boolean) | undefined {
  if (gaps.length === 0) return undefined;
  const boxed = toPolygons(offsetPaths(polygonPathsOf(gaps), PAINT_REACH)).map((polygon) => ({
    polygon,
    minX: Math.min(...polygon.outer.map(({ x }) => x)),
    maxX: Math.max(...polygon.outer.map(({ x }) => x)),
    minZ: Math.min(...polygon.outer.map(({ z }) => z)),
    maxZ: Math.max(...polygon.outer.map(({ z }) => z)),
  }));
  return (x, z) => boxed.some(({ polygon, minX, maxX, minZ, maxZ }) => x >= minX && x <= maxX && z >= minZ && z <= maxZ && pointInPolygons([polygon], x, z));
}

const polygonPathsOf = (polygons: readonly Polygon[]) => polygons.flatMap(({ outer, holes }) => polygonPaths(outer, holes));
