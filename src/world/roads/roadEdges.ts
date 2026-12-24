/**
 * What lies along the edge of a carriageway: loose gravel where it ends on open ground, and
 * the dirt that collects against a kerb where it has a pavement.
 *
 * The asphalt used to end in one clean line whatever it lay on, a ribbon cut out and put on
 * the grass, and the same even grey right up to a kerb. The rule is one for every road:
 *
 *     the carriageway's outline is followed round, corners and islands included,
 *     and is a verge where no pavement stands along it, a gutter where one does,
 *     and nothing where the road only carries on in another way (a deck, a ramp).
 *
 * Pure planning: rows of points with the direction out of the road at each. They are laid as
 * strips of the road paint's mesh (roadMarkings.ts) and coloured by its shader.
 */
import { pointInFootprint } from '@/world/geo';
import type { SurfaceArea, SurfaceTile, SurfaceWay } from './roadSurface';
import type { LocalPoint } from '@/world/types';

export type EdgeKind = 'verge' | 'gutter';

export interface EdgePoint {
  x: number;
  z: number;
  /** Out of the carriageway, a unit long (longer round a corner, to keep the strip's width). */
  outX: number;
  outZ: number;
  /** 0 at an end where the road goes on, so the strip dies away there instead of stopping. */
  strength: number;
  /** The surface's height there, for an edge that is not on the ground. */
  y?: number;
}

export interface EdgeRun {
  kind: EdgeKind;
  points: EdgePoint[];
}

export interface RoadEdgeSource {
  tiles: ReadonlyArray<Pick<SurfaceTile, 'box' | 'carriageway'>>;
  ways: readonly SurfaceWay[];
  /** Paved squares, which kerb a street as a pavement does. */
  areas: readonly SurfaceArea[];
}

/** Metres outside the edge what lies along it is asked for. */
const PROBE = 0.6;
/** An edge longer than this is asked about more than once: a pavement can begin on it. */
const STEP = 12;
/** A way's pavement is the one along an edge this far from its own kerb, metres: the most the
 * surface's closing moves the outline out from the way (CLOSE_RADIUS, round a corner). */
const KERB_REACH = 3;
/** How far a strip takes to die away where the road goes on. */
const FADE = 2;
/** A shorter run is a scrap in a corner. */
const MIN_RUN = 2;
/** A point this near the line between its neighbours is left out, metres. The outlines have a
 * point every metre round a curve, and with all of them the edges alone were more triangles
 * than every line painted on the roads. */
const STRAIGHT = 0.06;
/** And on a deck no further from it in height than this: any more and the strip is under the asphalt. */
const LEVEL = 0.01;
/** A corner's offset grows by no more than this. */
const MITER_LIMIT = 1.6;
const CELL = 16;
const POINTS_PER_YIELD = 400;

/** The edges of `source`'s carriageways. `onRoad` says whether another carriageway at the
 * ground's level lies over a point outside them. */
export function* roadEdgesJob(
  source: RoadEdgeSource,
  onRoad: (x: number, z: number) => boolean,
): Generator<void, EdgeRun[], void> {
  const isPaved = pavedLookup(source);
  yield;
  const runs: EdgeRun[] = [];
  let worked = 0;
  for (const { box, carriageway } of source.tiles) {
    const onSeam = (a: LocalPoint, b: LocalPoint) => {
      const near = (u: number, v: number, side: number) => Math.abs(u - side) < 0.02 && Math.abs(v - side) < 0.02;
      return near(a.x, b.x, box.minX) || near(a.x, b.x, box.maxX) || near(a.z, b.z, box.minZ) || near(a.z, b.z, box.maxZ);
    };
    for (const { outer, holes } of carriageway) {
      for (const ring of [outer, ...holes]) {
        const points = distinct(ring);
        const count = points.length;
        if (count < 3) continue;
        let area = 0;
        for (let index = 0; index < count; index += 1) {
          const a = points[index];
          const b = points[(index + 1) % count];
          area += a.x * b.z - b.x * a.z;
        }
        // (dz, -dx) points out of a ring wound this way, and a hole's outside is its inside.
        const sign = (area >= 0 ? 1 : -1) * (ring === outer ? 1 : -1);
        const sides = points.map((a, index) => {
          const b = points[(index + 1) % count];
          const length = Math.hypot(b.x - a.x, b.z - a.z);
          return { length, outX: (sign * (b.z - a.z)) / length, outZ: (-sign * (b.x - a.x)) / length, seam: onSeam(a, b) };
        });
        // Each side in pieces, and what each piece is.
        const pieces: Array<{ from: EdgePoint; to: EdgePoint; kind: EdgeKind | null }> = [];
        const cornerAt = (index: number, side: number): EdgePoint => {
          const before = sides[(index - 1 + count) % count];
          const after = sides[index % count];
          const own = sides[side];
          const { x, z } = points[index % count];
          if (before.seam || after.seam) return { x, z, outX: own.outX, outZ: own.outZ, strength: 1 };
          const mx = before.outX + after.outX;
          const mz = before.outZ + after.outZ;
          const along = mx * own.outX + mz * own.outZ;
          const scale = along > 1e-3 ? Math.min(1 / along, MITER_LIMIT / Math.hypot(mx, mz)) : 0;
          return scale ? { x, z, outX: mx * scale, outZ: mz * scale, strength: 1 } : { x, z, outX: own.outX, outZ: own.outZ, strength: 1 };
        };
        for (let index = 0; index < count; index += 1) {
          const side = sides[index];
          const from = cornerAt(index, index);
          const to = cornerAt(index + 1, index);
          const steps = Math.max(1, Math.ceil(side.length / STEP));
          let last = from;
          for (let step = 0; step < steps; step += 1) {
            const t = (step + 1) / steps;
            const next = step === steps - 1 ? to : {
              x: from.x + (to.x - from.x) * t, z: from.z + (to.z - from.z) * t, outX: side.outX, outZ: side.outZ, strength: 1,
            };
            let kind: EdgeKind | null = null;
            if (!side.seam) {
              const x = (last.x + next.x) / 2 + side.outX * PROBE;
              const z = (last.z + next.z) / 2 + side.outZ * PROBE;
              kind = onRoad(x, z) ? null : isPaved(x, z) ? 'gutter' : 'verge';
            }
            pieces.push({ from: last, to: next, kind });
            last = next;
            if (++worked % POINTS_PER_YIELD === 0) yield;
          }
        }
        // Runs of one kind, from a change of kind on; round the whole ring where there is none.
        const total = pieces.length;
        const firstChange = pieces.findIndex((piece, index) => piece.kind !== pieces[(index - 1 + total) % total].kind);
        const start = Math.max(0, firstChange);
        for (let at = 0; at < total;) {
          const { kind } = pieces[(start + at) % total];
          const line: EdgePoint[] = [{ ...pieces[(start + at) % total].from }];
          let length = 0;
          let to = at;
          for (; to < total && pieces[(start + to) % total].kind === kind; to += 1) {
            const piece = pieces[(start + to) % total];
            length += Math.hypot(piece.to.x - piece.from.x, piece.to.z - piece.from.z);
            line.push({ ...piece.to });
          }
          if (kind && length >= MIN_RUN) {
            // At a tile's seam the next tile's strip carries on; where the road does, it fades.
            const fades = (piece: { from: EdgePoint; to: EdgePoint; kind: EdgeKind | null }) => (
              firstChange >= 0 && !(piece.kind === null && onSeam(piece.from, piece.to)));
            const before = fades(pieces[(start + at - 1 + total) % total]);
            const after = fades(pieces[(start + to) % total]);
            if (before) fadeStart(line);
            if (after) { line.reverse(); fadeStart(line); line.reverse(); }
            // The outside always on the one hand going along, so every strip faces up.
            if (sign > 0) line.reverse();
            runs.push({ kind, points: bends(line) });
          }
          at = to;
        }
      }
    }
  }
  return runs;
}

/** The strength of `line` from nothing at its first point to whole FADE along its first side. */
export function fadeStart(line: EdgePoint[]): void {
  const [a, b] = line;
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  if (length > FADE * 1.5) {
    const t = FADE / length;
    line.splice(1, 0, {
      x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t,
      outX: a.outX + (b.outX - a.outX) * t, outZ: a.outZ + (b.outZ - a.outZ) * t, strength: 1,
    });
  }
  a.strength = 0;
}

/** `line` without the points that do not bend it: Douglas-Peucker, by a stack. */
export function bends(line: EdgePoint[]): EdgePoint[] {
  const keep = new Uint8Array(line.length);
  keep[0] = 1;
  keep[line.length - 1] = 1;
  const spans: Array<[number, number]> = [[0, line.length - 1]];
  for (let span = spans.pop(); span; span = spans.pop()) {
    const [from, to] = span;
    const a = line[from];
    const dx = line[to].x - a.x;
    const dz = line[to].z - a.z;
    const length2 = dx * dx + dz * dz;
    let worst = 0;
    let at = -1;
    for (let index = from + 1; index < to; index += 1) {
      const { x, z, strength } = line[index];
      const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (z - a.z) * dz) / length2)) : 0;
      let off = Math.hypot(a.x + dx * t - x, a.z + dz * t - z);
      const { y } = line[index];
      if (y !== undefined) off = Math.max(off, (Math.abs(a.y! + (line[to].y! - a.y!) * t - y) * STRAIGHT) / LEVEL);
      // Where it has faded in to whole is a bend of its strength.
      if (strength !== line[index - 1].strength || strength !== line[index + 1].strength) off += 1;
      if (off > worst) { worst = off; at = index; }
    }
    if (worst <= STRAIGHT) continue;
    keep[at] = 1;
    spans.push([from, at], [at, to]);
  }
  return line.filter((_, index) => keep[index]);
}

/** A ring without its closing point and points on top of one another. */
function distinct(ring: readonly LocalPoint[]): LocalPoint[] {
  const points: LocalPoint[] = [];
  for (const point of ring) {
    const last = points[points.length - 1];
    if (!last || Math.hypot(point.x - last.x, point.z - last.z) > 1e-3) points.push(point);
  }
  while (points.length > 1 && Math.hypot(points[0].x - points[points.length - 1].x, points[0].z - points[points.length - 1].z) <= 1e-3) points.pop();
  return points;
}

/** Whether a point is within `reachOf` a way's centreline of it, for any of `ways`: null
 * leaves a way out. */
export function nearWays(ways: readonly SurfaceWay[], reachOf: (way: SurfaceWay) => number | null): (x: number, z: number) => boolean {
  const cells = new Map<number, Array<{ ax: number; az: number; bx: number; bz: number; reach: number }>>();
  // Keyed by a number, as every grid here is; a world is far inside 2^20 cells of its origin.
  const keyOf = (x: number, z: number) => (Math.floor(x / CELL) + 1_048_576) * 2_097_152 + (Math.floor(z / CELL) + 1_048_576);
  for (const way of ways) {
    const reach = reachOf(way);
    if (reach === null) continue;
    for (let index = 0; index + 1 < way.points.length; index += 1) {
      const a = way.points[index];
      const b = way.points[index + 1];
      const segment = { ax: a.x, az: a.z, bx: b.x, bz: b.z, reach };
      for (let x = Math.floor((Math.min(a.x, b.x) - reach) / CELL); x <= Math.floor((Math.max(a.x, b.x) + reach) / CELL); x += 1) {
        for (let z = Math.floor((Math.min(a.z, b.z) - reach) / CELL); z <= Math.floor((Math.max(a.z, b.z) + reach) / CELL); z += 1) {
          const key = keyOf(x * CELL, z * CELL);
          const cell = cells.get(key);
          if (cell) cell.push(segment);
          else cells.set(key, [segment]);
        }
      }
    }
  }
  return (x, z) => {
    for (const { ax, az, bx, bz, reach } of cells.get(keyOf(x, z)) ?? []) {
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(ax + dx * t - x, az + dz * t - z) <= reach) return true;
    }
    return false;
  };
}

/** Half a way's width at its widest, or null for one that is no carriageway. */
export function carriagewayReach(way: SurfaceWay): number | null {
  return way.layer === 'carriageway' || way.layer === 'cobble' ? Math.max(way.halfWidth, way.endHalfWidth ?? 0) : null;
}

/** Whether a pavement or a square stands at a point just outside a carriageway. */
function pavedLookup({ ways, areas }: RoadEdgeSource): (x: number, z: number) => boolean {
  const byKerb = nearWays(ways, (way) => {
    const half = way.pavement > 0 ? carriagewayReach(way) : null;
    return half === null ? null : half + KERB_REACH;
  });
  const boxes = areas.map((area) => ({
    area,
    minX: Math.min(...area.outer.map(({ x }) => x)), maxX: Math.max(...area.outer.map(({ x }) => x)),
    minZ: Math.min(...area.outer.map(({ z }) => z)), maxZ: Math.max(...area.outer.map(({ z }) => z)),
  }));
  return (x, z) => byKerb(x, z) || boxes.some(({ area, minX, maxX, minZ, maxZ }) => x >= minX && x <= maxX && z >= minZ && z <= maxZ
    && pointInFootprint({ x, z }, [area.outer as LocalPoint[], ...area.holes as LocalPoint[][]]));
}
