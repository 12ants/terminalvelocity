/**
 * The small gaps left between deck sheets.
 *
 * Inside a sheet its own closing joins its ways and paves a scrap of a hole (bridgeDecks.ts).
 * But ways are kept in sheets of their own where one stands too far over another somewhere
 * else along them: the street up to Gullmarsplan's roundabout is 2.5 m under the ring twenty
 * metres out, so the ring, the street and the ramps beside it were four sheets, and what no
 * one of them reached stood open in the middle of the lanes with a railing round it.
 *
 * A hole left by them all is road where it is small and lies in one plane. Every sheet beside it lays it, at one height, so none has an edge there.
 */
import { hypot2 } from '@/world/hypot';
import type { LocalPoint } from '@/world/types';
import { cleanPaths, offsetPaths, polygonArea, toPolygons, unionPaths, type ClipPaths, type Polygon } from './polygonOps';
import { CLOSE_RADIUS } from './roadSurface';

export interface GapStrip {
  sheet: number;
  line: readonly LocalPoint[];
  halfWidth: number;
  /** Its height `along` the line, `across` from -1 at one kerb to 1 at the other. */
  heightAt(along: number, across: number): number;
}

export interface DeckGap {
  polygon: Polygon;
  sheets: ReadonlySet<number>;
  heightAt(x: number, z: number): number;
}

/** A strip this near a gap's edge is beside it, metres: what the clipper rounds, and more. */
const BESIDE = 0.4;
/** Smaller than this is a sliver along a joint. */
const MIN_AREA = 0.5;
/** Larger than this between two sheets is open air, square metres, and longer than this too. */
const MAX_AREA = 60;
const MAX_EXTENT = 16;

/** Steeper than this anywhere between two points of its edge it is a bank between two roads that
 * part, metres a metre: the wedge at Tegelbacken, 1.5 m from the one lane's edge to the other's. */
const STEEPEST = 0.25;

function steepest(rim: readonly LocalPoint[], heightAt: (x: number, z: number) => number): number {
  const heights = rim.map(({ x, z }) => heightAt(x, z));
  let most = 0;
  for (let a = 0; a < rim.length; a += 1) {
    for (let b = a + 1; b < rim.length; b += 1) {
      const apart = Math.max(1, hypot2(rim[a].x - rim[b].x, rim[a].z - rim[b].z));
      most = Math.max(most, Math.abs(heights[a] - heights[b]) / apart);
    }
  }
  return most;
}

/** How far (x, z) is off a strip's kerb, 0 inside it, and the strip's height beside it. */
function besideStrip({ line, halfWidth, heightAt }: GapStrip, x: number, z: number): { off: number; height: number } {
  let best = { distance: Infinity, along: 0, across: 0 };
  let walked = 0;
  for (let index = 1; index < line.length; index += 1) {
    const a = line[index - 1];
    const dx = line[index].x - a.x;
    const dz = line[index].z - a.z;
    const length = hypot2(dx, dz);
    if (length < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (length * length)));
    const distance = hypot2(x - a.x - dx * t, z - a.z - dz * t);
    // Positive to the right of the way it runs, as a profile's own `across` is.
    if (distance < best.distance) best = { distance, along: walked + length * t, across: ((z - a.z) * dx - (x - a.x) * dz) / length };
    walked += length;
  }
  return { off: Math.max(0, best.distance - halfWidth), height: heightAt(best.along, Math.max(-1, Math.min(1, best.across / halfWidth))) };
}

/** The gaps between `strips` of different sheets, `grown` each sheet's own wider by the closing. */
export function* deckGapsJob(strips: readonly GapStrip[], grown: ReadonlyMap<number, ClipPaths>, evenEnough: (rim: readonly LocalPoint[], heightAt: (x: number, z: number) => number) => boolean): Generator<void, DeckGap[], void> {
  if (new Set(strips.map(({ sheet }) => sheet)).size < 2) return [];
  const lanes: Array<ClipPaths[number]> = [];
  for (const paths of grown.values()) {
    lanes.push(...cleanPaths(offsetPaths(unionPaths(paths), -CLOSE_RADIUS)));
    yield;
  }
  // Closed all round, and not the wedge between two that part: what is filled of that ends in
  // an edge across it, and the railings along the two ran on into the lanes to meet it.
  const holes = toPolygons(unionPaths(lanes)).flatMap((polygon) => polygon.holes.map((hole): Polygon => ({ outer: hole.slice().reverse(), holes: [] })));
  yield;
  const gaps: DeckGap[] = [];
  for (const polygon of holes) {
    if (!small(polygon)) continue;
    const beside = strips.filter((each) => polygon.outer.some(({ x, z }) => besideStrip(each, x, z).off <= BESIDE));
    const sheets = new Set(beside.map(({ sheet }) => sheet));
    if (sheets.size < 2) continue;
    /** Each strip's own height at its edge, and between them by how near each is. */
    const heightAt = (x: number, z: number) => {
      let total = 0;
      let weights = 0;
      for (const each of beside) {
        const { off, height } = besideStrip(each, x, z);
        const weight = 1 / (off + 0.05) ** 2;
        total += weight * height;
        weights += weight;
      }
      return total / weights;
    };
    if (!evenEnough(polygon.outer, heightAt) || steepest(polygon.outer, heightAt) > STEEPEST) continue;
    gaps.push({ polygon, sheets, heightAt });
    yield;
  }
  return gaps;
}

function small(polygon: Polygon): boolean {
  const xs = polygon.outer.map(({ x }) => x);
  const zs = polygon.outer.map(({ z }) => z);
  if (Math.max(...xs) - Math.min(...xs) > MAX_EXTENT || Math.max(...zs) - Math.min(...zs) > MAX_EXTENT) return false;
  const area = polygonArea(polygon);
  return area >= MIN_AREA && area <= MAX_AREA;
}
