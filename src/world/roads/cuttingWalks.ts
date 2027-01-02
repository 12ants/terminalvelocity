/**
 * The pavement that goes on along a street where it dips under a bridge.
 *
 * A street's pavement is laid on the ground, and in a cutting there is none: it stopped
 * square at the cutting's head, the kerb with it, and a metre and a half of bare floor
 * opened either side of the lanes, as far as the wall. Nineteen of the 35 kerb jumps at
 * ramps in the 40 places surveyed 2026-12-25 were that one. The rule:
 *
 *     a street with a pavement keeps its kerb through a cutting; the shoulder is the pavement.
 *
 * Laid along each of the cutting's walls (tunnelPlan.ts), which stop by themselves where
 * another dug road comes in; and, where the wall is open to a second carriageway beside the
 * first, over what is between the two kerbs. A side street on the ground is cut out of it,
 * rounded corner and all. In a tube there is none: its shoulder is the road's own.
 */
import { boundsOfPoints } from '@/world/spatialGrid';
import type { LocalPoint } from '@/world/types';
import { differenceToPolygons, polygonPaths, type Box, type Polygon } from './polygonOps';
import type { SurfaceTile } from './roadSurface';
import { buildSidewalkPieceJob, KERB_HEIGHT, type SidewalkPiece } from './sidewalks';
import { TUNNEL_SHOULDER, type TunnelMedian, type TunnelPlan, type TunnelWallLine } from './tunnelPlan';

/** How far the strip goes in under the wall, metres: the two are cut to the same line. */
const UNDER_WALL = 0.05;
/** A strip shorter than this between two streets that come in is a stub, not a pavement. */
const MIN_LENGTH = 4;
/** A road's part of the strip between two carriageways, at its narrowest: less is where the
 * two run together, and a sliver of kerb there would stand between two lanes. */
const MIN_MEDIAN = 0.25;
/** Two stations nearer than this are one: a wall opened between two has its point twice. */
const SAME_STATION = 0.05;
/** Room round a strip's own box: none of its edges carries on in another piece. */
const BOX_MARGIN = 1;

/** One stretch of pavement: its kerb and its far edge, point by point, and the road's height
 * at each. */
interface Strip {
  kerb: LocalPoint[];
  back: LocalPoint[];
  heights: number[];
  far: number[];
}

/** The strip's cross-section at a station, or null where there is no pavement. */
type Station = { kerb: LocalPoint; back: LocalPoint; height: number; far: number } | null;

/** The unit vector out from the road at `index` of a line along its `side`. */
function outward(points: readonly LocalPoint[], index: number, side: -1 | 1): LocalPoint {
  const before = points[Math.max(0, index - 1)];
  const after = points[Math.min(points.length - 1, index + 1)];
  const length = Math.hypot(after.x - before.x, after.z - before.z) || 1;
  // Across (-dz, dx) is side 1.
  return { x: (-(after.z - before.z) / length) * side, z: ((after.x - before.x) / length) * side };
}

function meets(a: Box | null, b: Box): boolean {
  return !!a && a.minX <= b.maxX && a.maxX >= b.minX && a.minZ <= b.maxZ && a.maxZ >= b.minZ;
}

function lengthOf(points: readonly LocalPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  return length;
}

/** The stretches of a line of `count` stations that are long enough to be a pavement. */
function stripsOf(count: number, stationAt: (index: number) => Station): Strip[] {
  const strips: Strip[] = [];
  let strip: Strip | null = null;
  for (let index = 0; index < count; index += 1) {
    const station = stationAt(index);
    if (!station) { strip = null; continue; }
    const last = strip?.kerb.at(-1);
    if (last && Math.hypot(station.kerb.x - last.x, station.kerb.z - last.z) < SAME_STATION) continue;
    if (!strip) strips.push(strip = { kerb: [], back: [], heights: [], far: [] });
    strip.kerb.push(station.kerb);
    strip.back.push(station.back);
    strip.heights.push(station.height);
    strip.far.push(station.far);
  }
  return strips.filter(({ kerb }) => lengthOf(kerb) >= MIN_LENGTH);
}

function wallStrips({ points, floor, side }: TunnelWallLine, isPaved: (point: LocalPoint) => boolean): Strip[] {
  return stripsOf(points.length, (index) => {
    const point = points[index];
    if (!isPaved(point)) return null;
    const out = outward(points, index, side);
    return {
      kerb: { x: point.x - out.x * TUNNEL_SHOULDER, z: point.z - out.z * TUNNEL_SHOULDER },
      back: { x: point.x + out.x * UNDER_WALL, z: point.z + out.z * UNDER_WALL },
      height: floor[index],
      far: floor[index],
    };
  });
}

function medianStrips({ points, floor, room, far, side }: TunnelMedian, isPaved: (point: LocalPoint) => boolean): Strip[] {
  return stripsOf(points.length, (index) => {
    const out = outward(points, index, side);
    const back = { x: points[index].x + out.x * room[index], z: points[index].z + out.z * room[index] };
    return room[index] >= MIN_MEDIAN && isPaved(back) ? { kerb: points[index], back, height: floor[index], far: far[index] } : null;
  });
}

/** The road's height beside (x, z): along the strip, and across it to its far edge. */
function heightOver({ kerb, back, heights, far }: Strip): (x: number, z: number) => number {
  return (x, z) => {
    let best = Infinity;
    let height = heights[0];
    for (let index = 1; index < kerb.length; index += 1) {
      const a = kerb[index - 1];
      const dx = kerb[index].x - a.x;
      const dz = kerb[index].z - a.z;
      const lengthSq = dx * dx + dz * dz;
      const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq)) : 0;
      const away = (x - a.x - dx * t) ** 2 + (z - a.z - dz * t) ** 2;
      if (away >= best) continue;
      best = away;
      const near = heights[index - 1] + (heights[index] - heights[index - 1]) * t;
      const beyond = far[index - 1] + (far[index] - far[index - 1]) * t;
      const width = Math.hypot(
        back[index - 1].x + (back[index].x - back[index - 1].x) * t - a.x - dx * t,
        back[index - 1].z + (back[index].z - back[index - 1].z) * t - a.z - dz * t,
      );
      height = near + (beyond - near) * Math.min(1, Math.sqrt(away) / Math.max(width, 1e-6));
    }
    return height;
  };
}

/**
 * The pavements along the cuttings of `plan`, each at its own heights. `isPaved` says
 * whether a road has a pavement at a point: a motorway or a railway has none.
 * `tiles` hold the streets on the ground, and `gores` what is road between two in the cutting
 * (gores.ts).
 */
export function* cuttingWalksJob(
  plan: Pick<TunnelPlan, 'walls' | 'medians'>,
  isPaved: (roadId: string, point: LocalPoint) => boolean,
  tiles: ReadonlyArray<Pick<SurfaceTile, 'box' | 'carriageway' | 'cobble'>>,
  gores: readonly Polygon[] = [],
  /** Takes the outline of every strip laid, for what is left open beside them (cuttingBeds.ts). */
  laid: Polygon[] = [],
): Generator<void, SidewalkPiece[], void> {
  const strips = [
    ...plan.walls.flatMap((wall) => (wall.kind === 'cutting' && !wall.across ? wallStrips(wall, (point) => isPaved(wall.roadId, point)) : [])),
    ...plan.medians.flatMap((median) => medianStrips(median, (point) => median.apart === true || isPaved(median.roadId, point))),
  ];
  yield;
  const pieces: SidewalkPiece[] = [];
  for (const strip of strips) {
    const roadAt = heightOver(strip);
    const whole = [...strip.kerb, ...strip.back.slice().reverse()];
    // Only its edge along the lanes is a kerb: the road beside it, as wide again.
    const road: Polygon = {
      outer: [...strip.kerb, ...strip.kerb.map((point, index) => ({
        x: 2 * point.x - strip.back[index].x, z: 2 * point.z - strip.back[index].z,
      })).reverse()],
      holes: [],
    };
    const box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const { x, z } of whole) {
      box.minX = Math.min(box.minX, x - BOX_MARGIN); box.maxX = Math.max(box.maxX, x + BOX_MARGIN);
      box.minZ = Math.min(box.minZ, z - BOX_MARGIN); box.maxZ = Math.max(box.maxZ, z + BOX_MARGIN);
    }
    const streets = tiles.filter((tile) => meets(tile.box, box))
      .flatMap((tile) => [...tile.carriageway, ...tile.cobble])
      .concat(gores)
      .filter(({ outer }) => meets(boundsOfPoints(outer), box));
    const outlines = streets.length
      ? differenceToPolygons(polygonPaths(whole), streets.flatMap(({ outer, holes }) => polygonPaths(outer, holes)))
      : [{ outer: whole, holes: [] }];
    if (outlines.length === 0) continue;
    laid.push(...outlines);
    pieces.push(yield* buildSidewalkPieceJob(outlines, [road, ...streets], {
      paving: { heightAt: (x, z) => roadAt(x, z) + KERB_HEIGHT, contoursIn: () => [] },
      roadAt,
    }, box));
    yield;
  }
  return pieces;
}
