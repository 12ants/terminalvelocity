/**
 * What is left open over a cutting, paved.
 *
 * The ground is opened over a cutting's whole footprint (TunnelPlan.cuttings), and what covers
 * the opening again is laid by five others: the lanes, the shoulders, the walls' tops, the
 * pavements and the strips between two carriageways (cuttingWalks.ts). Each ends by a rule of
 * its own, and where one ended short of the opening there was nothing at all: the sky showed
 * through the nose of a traffic island at Danvikstull, Bergshamra and Häggvik, and through a
 * street corner at Skanstull. So whatever none of them covers is found here, and paved.
 *
 * And where a street's asphalt ends over the opening, a step above what lies in it, a slope goes
 * down from its edge: an edge has nothing under it, and the sky showed between the two.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';
import { boundsOfPoints } from '@/world/spatialGrid';
import {
  bufferPolylines, cleanPaths, differencePaths, intersectPaths, offsetPaths, pathsToRings, polygonArea, polygonPaths, ringsToPaths, toPolygons, unionPaths,
  type Box, type ClipPaths, type Polygon,
} from './polygonOps';
import { pointInPolygons, type SurfaceTile } from './roadSurface';
import type { RoadElevationProfile } from './roadElevationProfile';
import { buildSidewalkPieceJob, type SidewalkPiece } from './sidewalks';
import { TUNNEL_WALL_THICKNESS, type TunnelPlan } from './tunnelPlan';

/** What is left is nothing where it is narrower than twice this, metres: two that are laid to
 * one line are a clipper's unit or two apart. */
const SLIVER = 0.02;
/** How far in under what is round it the paving goes, metres, and how far below that it lies:
 * laid edge to edge the two are cut at different points of the same line. */
const UNDER = 0.15;
const LOWER = 0.02;
/** Less than this is no hole anyone sees, square metres. */
const MIN_AREA = 0.01;
/** How far out from a street's edge the slope down from it goes, and how far in under, metres. */
const SLOPE = 0.35;
const SLOPE_UNDER = 0.05;
/** A step lower than this has no slope, metres. */
const SLOPE_MIN = 0.06;
/** And none smaller than this, m2. */
const SLOPE_MIN_AREA = 0.3;
/** Not raised to clear what is under it, as a pavement on the ground is: there is nothing
 * there, and raised along a bank the top of it stood a foot out of the ground. */
const BED_FIT = { bury: 0.02, float: 0.02, raise: false };
/** A bridge this near the street's height lies on it, metres. */
const LOW_DECK = 1;
/** A shoulder this much lower than its road lies under a street, metres. */
const LET_DOWN = 0.05;
/** How near something has to be to an opening to matter for its height, metres. */
const REACH = 8;

function meets(a: Box, b: Box, room = 0): boolean {
  return a.minX <= b.maxX + room && a.maxX >= b.minX - room && a.minZ <= b.maxZ + room && a.maxZ >= b.minZ - room;
}

/** A strip between two lines `from` and `to` metres out of `points`, toward `out`. */
function strip(points: readonly LocalPoint[], out: (index: number) => LocalPoint, from: number, to: number): LocalPoint[] {
  const line = (reach: number) => points.map(({ x, z }, index) => ({ x: x + out(index).x * reach, z: z + out(index).z * reach }));
  return [...line(from), ...line(to).reverse()];
}

/** How far (x, z) is from the segment a to b, and how far along it, 0 to 1. */
function toSegment(x: number, z: number, a: LocalPoint, b: LocalPoint): { distance: number; t: number } {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
  return { distance: Math.hypot(x - a.x - dx * t, z - a.z - dz * t), t };
}

/** Every ring run the same way round, or two over each other cancel out. */
function alike(ring: LocalPoint[]): LocalPoint[] {
  let area = 0;
  for (let index = 0, before = ring.length - 1; index < ring.length; before = index, index += 1) {
    area += ring[before].x * ring[index].z - ring[index].x * ring[before].z;
  }
  return area < 0 ? ring.reverse() : ring;
}

function squareTo(points: readonly LocalPoint[], index: number): LocalPoint {
  const before = points[Math.max(0, index - 1)];
  const after = points[Math.min(points.length - 1, index + 1)];
  const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
  return { x: -(after.z - before.z) / length, z: (after.x - before.x) / length };
}

/** The lanes of the roads in a cutting, without their shoulders. */
function lanesOf({ floors }: Pick<TunnelPlan, 'floors'>): ClipPaths {
  const rings = floors.flatMap(({ kind, points, across, roadHalfWidth }) => (kind !== 'cutting' ? [] : points.slice(1).map((_, index) => (
    strip(points.slice(index, index + 2), (at) => across?.[index + at] ?? squareTo(points, index + at), -roadHalfWidth, roadHalfWidth)
  ))));
  return rings.length ? unionPaths(ringsToPaths(rings.map(alike))) : [];
}

/** What the cutting itself covers of its opening: lanes, shoulders, corners and wall tops. */
function coveredByPlan(plan: Pick<TunnelPlan, 'floors' | 'walls' | 'corners'>): ClipPaths {
  const rings: LocalPoint[][] = [];
  for (const { kind, points, across, halfWidth, roadHalfWidth, drops } of plan.floors) {
    if (kind !== 'cutting' || points.length < 2) continue;
    const out = (index: number) => across?.[index] ?? squareTo(points, index);
    // Segment by segment: round a tight bend the strip crosses itself, and a ring that does is
    // empty where it has run round twice.
    for (let index = 1; index < points.length; index += 1) {
      // A shoulder let down under a street (gores.ts) covers nothing: that is for the street to
      // do, and at its corners there is none.
      const [minus, plus] = [0, 1].map((side) => (drops && (drops[side][index - 1] > LET_DOWN || drops[side][index] > LET_DOWN) ? roadHalfWidth : halfWidth));
      rings.push(strip(points.slice(index - 1, index + 1), (at) => out(index - 1 + at), -minus, plus));
    }
  }
  for (const { kind, lip, points, side } of plan.walls) {
    if (kind !== 'cutting' || lip) continue;
    for (let index = 1; index < points.length; index += 1) {
      rings.push(strip(points.slice(index - 1, index + 1), (at) => squareTo(points, index - 1 + at), 0, side * TUNNEL_WALL_THICKNESS));
    }
  }
  for (const { kind, points } of plan.corners) if (kind === 'cutting') rings.push([...points]);
  return rings.length ? unionPaths(ringsToPaths(rings.map(alike))) : [];
}

/** The floor of the road nearest a point of `near`, and how far off its shoulder it is. */
function floorNear({ floors }: Pick<TunnelPlan, 'floors'>, near: Box): (x: number, z: number) => { off: number; height: number } | null {
  const roads: Array<{ a: LocalPoint; b: LocalPoint; from: number; to: number; halfWidth: number }> = [];
  for (const { kind, points, heights, halfWidth } of floors) {
    if (kind !== 'cutting') continue;
    for (let index = 1; index < points.length; index += 1) {
      const [a, b] = [points[index - 1], points[index]];
      if (meets(boundsOfPoints([a, b])!, near, REACH + halfWidth)) roads.push({ a, b, from: heights[index - 1], to: heights[index], halfWidth });
    }
  }
  return (x, z) => {
    let found: { off: number; height: number } | null = null;
    for (const { a, b, from, to, halfWidth } of roads) {
      const { distance, t } = toSegment(x, z, a, b);
      if (found && distance - halfWidth >= found.off) continue;
      found = { off: distance - halfWidth, height: from + (to - from) * t };
    }
    return found;
  };
}

/** The outlines of the bridges among `roads` where they are still at the street's height. */
export function lowDeckPaths(roads: readonly WorldRoad[], profiles: ReadonlyMap<string, RoadElevationProfile>): ClipPaths {
  return roads.flatMap((road) => {
    const samples = road.structure === 'bridge' ? profiles.get(road.id)?.samples : undefined;
    if (!samples) return [];
    const low = samples.map(({ height, grade }) => grade === undefined || Math.abs(height - grade) < LOW_DECK);
    const lines: LocalPoint[][] = [];
    for (let index = 1; index < samples.length; index += 1) {
      if (!low[index - 1] && !low[index]) continue;
      if (index > 1 && (low[index - 2] || low[index - 1]) && lines.length) lines[lines.length - 1].push(samples[index].point);
      else lines.push([samples[index - 1].point, samples[index].point]);
    }
    return lines.length ? [...bufferPolylines(lines, road.width / 2 + SLOPE)] : [];
  });
}

/**
 * The paving over what `plan` opens and nothing covers. `tiles` hold the streets on the ground,
 * `laid` what else lies over the opening (the pavements along the cuttings, what is road between
 * two), `groundAt` is the height of the ground the opening is cut in and `streetAt` of a street's
 * asphalt on it. `lowDecks` are the bridges' first metres, still at the street's height: the
 * street's edge is under them, and a slope from it came up through their asphalt.
 */
export function* cuttingBedsJob(
  plan: Pick<TunnelPlan, 'cuttings' | 'floors' | 'walls' | 'corners'>,
  tiles: ReadonlyArray<Pick<SurfaceTile, 'box' | 'carriageway' | 'cobble' | 'gravel'>>,
  laid: readonly Polygon[],
  groundAt: (x: number, z: number) => number,
  streetAt: (x: number, z: number) => number,
  lowDecks: ClipPaths = [],
): Generator<void, SidewalkPiece[], void> {
  if (plan.cuttings.length === 0) return [];
  const own = coveredByPlan(plan);
  yield;
  const left = toPolygons(differencePaths(plan.cuttings, own));
  yield;
  const pieces: SidewalkPiece[] = [];
  const rims = pathsToRings(plan.cuttings).map((ring) => ({ ring, box: boundsOfPoints(ring)! }));
  for (const open of left) {
    if (polygonArea(open) < MIN_AREA) continue;
    const box = boundsOfPoints(open.outer)!;
    const over = [
      ...tiles.filter((tile) => meets(tile.box, box)).flatMap((tile) => [...tile.carriageway, ...tile.cobble, ...tile.gravel]),
      ...laid,
    ].filter(({ outer }) => meets(boundsOfPoints(outer)!, box));
    const rest = over.length
      ? differencePaths(polygonPaths(open.outer, open.holes), unionPaths(over.flatMap(({ outer, holes }) => polygonPaths(outer, holes))))
      : polygonPaths(open.outer, open.holes);
    const holes = toPolygons(cleanPaths(offsetPaths(offsetPaths(rest, -SLIVER), SLIVER + UNDER)));
    yield;
    for (const hole of holes) {
      if (polygonArea(hole) < MIN_AREA) continue;
      const near = boundsOfPoints(hole.outer)!;
      const floorAt = floorNear(plan, near);
      const edges = rims.filter((rim) => meets(rim.box, near, REACH)).flatMap(({ ring }) => ring.flatMap((b, index) => {
        const a = ring[(index + ring.length - 1) % ring.length];
        return meets(boundsOfPoints([a, b])!, near, REACH) ? [{ a, b }] : [];
      }));
      /** Each road's height at its shoulder and the ground's at the opening's rim, and between
       * them by how near each is: where the two are a step apart it is a bank. */
      const heightAt = (x: number, z: number) => {
        let total = 0;
        let weights = 0;
        const add = (off: number, height: number) => {
          const weight = 1 / (Math.max(0, off) + 0.05) ** 2;
          total += weight * height;
          weights += weight;
        };
        const road = floorAt(x, z);
        if (road) add(road.off, road.height);
        let rim = Infinity;
        for (const { a, b } of edges) rim = Math.min(rim, toSegment(x, z, a, b).distance);
        if (rim < Infinity || weights === 0) add(rim < Infinity ? rim : 0, groundAt(x, z));
        return total / weights - LOWER;
      };
      pieces.push(yield* buildSidewalkPieceJob([hole], [], { paving: { heightAt, contoursIn: () => [] }, roadAt: heightAt }, {
        minX: near.minX - 1, minZ: near.minZ - 1, maxX: near.maxX + 1, maxZ: near.maxZ + 1,
      }, [], null, BED_FIT));
      yield;
    }
  }
  const streets = unionPaths(tiles.filter((tile) => rims.some((rim) => meets(tile.box, rim.box)))
    .flatMap((tile) => [...tile.carriageway, ...tile.cobble])
    .filter(({ outer }) => rims.some((rim) => meets(boundsOfPoints(outer)!, rim.box)))
    .flatMap(({ outer, holes }) => polygonPaths(outer, holes)));
  yield;
  if (streets.length === 0) return pieces;
  const band = differencePaths(offsetPaths(streets, SLOPE), offsetPaths(streets, -SLOPE_UNDER));
  yield;
  const slopes = toPolygons(cleanPaths(offsetPaths(differencePaths(intersectPaths(band, plan.cuttings), unionPaths([...lanesOf(plan), ...lowDecks, ...laid.flatMap(({ outer, holes }) => polygonPaths(outer, holes))])), SLIVER)));
  yield;
  const edges = pathsToRings(streets).flatMap((ring) => ring.map((b, index) => ({ a: ring[(index + ring.length - 1) % ring.length], b })));
  const asphalt = toPolygons(streets);
  for (const slope of slopes) {
    // What is left of one between two roads' lanes was a pale chip in the asphalt at Häggvik.
    if (polygonArea(slope) < SLOPE_MIN_AREA) continue;
    const near = boundsOfPoints(slope.outer)!;
    const floorAt = floorNear(plan, near);
    const rim = edges.filter(({ a, b }) => meets(boundsOfPoints([a, b])!, near, SLOPE));
    const low = (x: number, z: number) => floorAt(x, z)?.height ?? streetAt(x, z);
    if (!slope.outer.some(({ x, z }) => streetAt(x, z) - low(x, z) > SLOPE_MIN)) continue;
    const heightAt = (x: number, z: number) => {
      const street = streetAt(x, z) - LOWER;
      if (pointInPolygons(asphalt, x, z)) return street;
      let off: number = SLOPE;
      for (const { a, b } of rim) off = Math.min(off, toSegment(x, z, a, b).distance);
      return street + (Math.min(street, low(x, z)) - street) * (off / SLOPE);
    };
    pieces.push(yield* buildSidewalkPieceJob([slope], [], {
      // Cut along the edge itself, or the slope began a hand below it.
      paving: { heightAt, contoursIn: () => ringsToPaths(rim.map(({ a, b }) => [a, b])) }, roadAt: heightAt,
    }, { minX: near.minX - 1, minZ: near.minZ - 1, maxX: near.maxX + 1, maxZ: near.maxZ + 1 }, [], null, BED_FIT));
    yield;
  }
  return pieces;
}
