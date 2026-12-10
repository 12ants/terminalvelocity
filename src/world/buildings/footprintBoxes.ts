/**
 * Covers a building footprint with oriented boxes for its collider, the only solid shape
 * the physics engine has (see physics/types.ts), keeping every box's outer faces on the
 * facades the player sees.
 *
 * One box, the minimum-area rectangle of the hull, is solid air wherever the outline falls
 * short of it: a car stopped short of a chamfered corner, a walker bumped into nothing in
 * the mouth of an L. Taken for every footprint that filled 65% of it, that was a tenth of
 * all the footprint area in the shipped areas again, outside the buildings; and the
 * footprints that did not get one got thin walls round a hollow. So a footprint is covered
 * in one of three ways, tightest first:
 *
 * - **One box**, where the rectangle stays within BOX_TOLERANCE of the outline all round.
 * - **Rectangles**, where every facade is square to one frame (an L, a T, a block with
 *   wings and courtyards, most of a city): the footprint snapped to that frame and cut on
 *   its own lines into rectangles, which tile it exactly and solidly.
 * - **Walls**, for anything else: a box behind each facade with its outer face on it,
 *   reaching in to the far facade, and a core of rectangles filling whatever the walls
 *   do not reach, so the roof is still something to stand on.
 *
 * Pure geometry, in the footprint's own metres: no THREE, no physics.
 */
import { polygonArea, minAreaOrientedRect } from '@/world/orientedRect';
import { pointInFootprint, pointInRing, pointSegmentDistanceSquared } from '@/world/geo';
import type { LocalPoint } from '@/world/types';

/** A box in plan: centred on `center`, its local x along (cos yaw, sin yaw). */
export interface FootprintBox {
  center: LocalPoint;
  yaw: number;
  halfWidth: number;
  halfDepth: number;
}

export type FootprintCover = { kind: 'box' | 'pieces' | 'walls'; boxes: FootprintBox[] };

/** How far a single box may stand off the outline anywhere and still be the collider. A
 * walker's radius is about this, so a gap narrower than it is one nobody can stand in. */
const BOX_TOLERANCE = 0.3;
/** How far a facade may stray across its length from the frame it is squared to. Mapped
 * outlines of square buildings are a few centimetres out; a wall a degree off over 30m is
 * half a metre, and is a slanted wall, not a square one. */
const SQUARE_TOLERANCE = 0.3;
/** How far snapping to the frame may move any corner of the outline. */
const SNAP_LIMIT = 0.35;
/** Parallel facade lines closer than this are one line, so two walls a few centimetres
 * apart do not cut a sliver of a box between them. */
const LINE_MERGE = 0.2;
/** Most rectangles a square footprint is cut into before it is covered by walls instead:
 * a staircase of setbacks that needs more is no better served by rectangles. */
const MAX_PIECES = 32;
/** Grid cells a square footprint's lines may make before it is not worth cutting. */
const MAX_GRID_CELLS = 4096;
/** How far a wall box reaches in from its facade, at most: past it the core fills in.
 * Deep enough for the walls alone to fill most buildings. */
const WALL_DEPTH = 40;
/** Most walls stacked behind a facade at a sharp corner (see wallBoxes). Six at the ratio
 * of a 45 degree corner reach 30m. */
const MAX_WALL_LAYERS = 6;
/** How far a wall's outline may stray outside the footprint before it is made shallower. */
const INSIDE_TOLERANCE = 0.05;
/** Thinnest a wall box is made, where the far facade is closer than this. */
const MIN_WALL_DEPTH = 0.1;
/** Depth of the shallowest wall in a stack at a sharp corner (see wallBoxes): what is
 * left hollow at the point, about a walker's radius. */
const WALL_SKIN = 0.3;
/** Side of the cells the core is filled from: a cell is filled wherever the walls leave
 * some of it uncovered, so the roof has holes only narrower than a cell. A cell is only
 * filled clear of the facades by half its diagonal, and CORE_CELL * sqrt(2) is inside
 * STACK_DEPTH, so the core and a corner's stack meet. */
const CORE_CELL = 1.5;
/** About how many cells a core is worked out on at most, before CORE_CELL is coarsened. */
const CORE_GRID_CELLS = 1024;
/** Most core rectangles before the cells are made coarser. */
const MAX_CORE_PIECES = 24;
/** Outline points closer than this are one. */
const POINT_MERGE = 0.05;
/** A corner whose removal moves the outline less than this is not a corner: a curved
 * facade mapped as a dozen points is a few walls, not a dozen. Under the tolerance the
 * box test allows a whole box, so it is never what decides a collider's shape. */
const STRAIGHT_TOLERANCE = 0.15;

const distance = (a: LocalPoint, b: LocalPoint) => Math.hypot(b.x - a.x, b.z - a.z);

/** The ring without its repeated closing point, doubled points or corners on a straight
 * line, which would each be a box of their own for nothing. */
export function cleanRing(ring: readonly LocalPoint[]): LocalPoint[] {
  const points: LocalPoint[] = [];
  for (const point of ring) {
    const last = points[points.length - 1];
    if (!last || distance(last, point) > POINT_MERGE) points.push(point);
  }
  while (points.length > 1 && distance(points[0], points[points.length - 1]) <= POINT_MERGE) points.pop();
  let removed = true;
  while (removed && points.length > 3) {
    removed = false;
    for (let index = 0; index < points.length && points.length > 3; index += 1) {
      const previous = points[(index + points.length - 1) % points.length];
      const next = points[(index + 1) % points.length];
      const point = points[index];
      if (pointSegmentDistanceSquared(point.x, point.z, previous, next) <= STRAIGHT_TOLERANCE ** 2) {
        points.splice(index, 1);
        index -= 1;
        removed = true;
      }
    }
  }
  return points;
}

function outlineDistance(point: LocalPoint, rings: readonly LocalPoint[][]): number {
  let best = Infinity;
  for (const ring of rings) {
    for (let index = 0; index < ring.length; index += 1) {
      best = Math.min(best, pointSegmentDistanceSquared(point.x, point.z, ring[index], ring[(index + 1) % ring.length]));
    }
  }
  return Math.sqrt(best);
}

/** Whether `box` stays within BOX_TOLERANCE of `ring` all round. The box encloses the
 * hull, so only its boundary can stand off the outline; walked at half-metre steps, which
 * finds the corner a chamfer cuts and the mouth of an L alike. */
function boxHugs(box: FootprintBox, ring: LocalPoint[]): boolean {
  // Finer than a walker on a house, no more than 400 samples round a warehouse.
  const step = (box.halfWidth + box.halfDepth) / 100;
  const cos = Math.cos(box.yaw);
  const sin = Math.sin(box.yaw);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
    x: box.center.x + u * box.halfWidth * cos - v * box.halfDepth * sin,
    z: box.center.z + u * box.halfWidth * sin + v * box.halfDepth * cos,
  }));
  for (let side = 0; side < 4; side += 1) {
    const a = corners[side];
    const b = corners[(side + 1) % 4];
    const steps = Math.max(1, Math.ceil(distance(a, b) / Math.max(0.5, step)));
    for (let step = 0; step < steps; step += 1) {
      const point = { x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps };
      if (!pointInRing(point, ring) && outlineDistance(point, [ring]) > BOX_TOLERANCE) return false;
    }
  }
  return true;
}

/** Angle mod 90 degrees, in [0, PI / 2). */
const quarter = (angle: number) => ((angle % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);

/** The frame most of the outline's length is square to: the length-weighted mean of the
 * edge directions, mod 90 degrees, that fall within a degree of the best supported one. */
export function dominantFrame(ring: readonly LocalPoint[]): number {
  const edges = ring.map((point, index) => {
    const next = ring[(index + 1) % ring.length];
    return { angle: quarter(Math.atan2(next.z - point.z, next.x - point.x)), length: distance(point, next) };
  });
  const window = Math.PI / 180;
  const gap = (a: number, b: number) => {
    const raw = Math.abs(a - b);
    return Math.min(raw, Math.PI / 2 - raw);
  };
  let best = edges[0]?.angle ?? 0;
  let bestScore = -1;
  for (const candidate of edges) {
    let score = 0;
    for (const edge of edges) if (gap(edge.angle, candidate.angle) <= window) score += edge.length;
    if (score > bestScore) {
      bestScore = score;
      best = candidate.angle;
    }
  }
  // The weighted mean, taken as offsets from `best` so the wrap at 90 degrees cannot split it.
  let sum = 0;
  let weight = 0;
  for (const edge of edges) {
    let offset = edge.angle - best;
    if (offset > Math.PI / 4) offset -= Math.PI / 2;
    if (offset < -Math.PI / 4) offset += Math.PI / 2;
    if (Math.abs(offset) <= window) {
      sum += offset * edge.length;
      weight += edge.length;
    }
  }
  return best + (weight > 0 ? sum / weight : 0);
}

interface Run {
  /** 'v' for a facade along the frame's u axis (its v is constant), 'u' for one along v. */
  axis: 'u' | 'v';
  value: number;
  length: number;
}

/** Each line value replaced by the mean of the values within LINE_MERGE of it, in
 * chains, so that close parallel facades become one line. */
function clusterLines(values: number[]): Map<number, number> {
  const sorted = [...new Set(values)].sort((a, b) => a - b);
  const result = new Map<number, number>();
  let group: number[] = [];
  const flush = () => {
    const mean = group.reduce((sum, value) => sum + value, 0) / group.length;
    for (const value of group) result.set(value, mean);
    group = [];
  };
  for (const value of sorted) {
    if (group.length && value - group[group.length - 1] > LINE_MERGE) flush();
    group.push(value);
  }
  if (group.length) flush();
  return result;
}

/**
 * A footprint whose every facade is square to one frame, cut into rectangles that tile it:
 * the outline snapped to the frame, a grid laid on its own lines, the cells inside it
 * merged greedily into the largest rectangles they make. Null when a facade is not square
 * to the frame, snapping would move a corner past SNAP_LIMIT, or it takes too many boxes.
 */
function squarePieces(rings: readonly LocalPoint[][], angle: number): FootprintBox[] | null {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const toFrame = (point: LocalPoint) => ({ u: point.x * cos + point.z * sin, v: -point.x * sin + point.z * cos });
  const ringRuns: Run[][] = [];
  for (const ring of rings) {
    const runs: Run[] = [];
    const points = ring.map(toFrame);
    for (let index = 0; index < points.length; index += 1) {
      const a = points[index];
      const b = points[(index + 1) % points.length];
      const du = b.u - a.u;
      const dv = b.v - a.v;
      const length = Math.hypot(du, dv);
      if (length < 1e-6) continue;
      const alongU = Math.abs(dv) <= SQUARE_TOLERANCE;
      const alongV = Math.abs(du) <= SQUARE_TOLERANCE;
      if (!alongU && !alongV) return null;
      const axis = alongU && alongV ? (Math.abs(du) >= Math.abs(dv) ? 'v' : 'u') : alongU ? 'v' : 'u';
      const value = axis === 'v' ? (a.v + b.v) / 2 : (a.u + b.u) / 2;
      const last = runs[runs.length - 1];
      if (last && last.axis === axis) {
        last.value = (last.value * last.length + value * length) / (last.length + length);
        last.length += length;
      } else {
        runs.push({ axis, value, length });
      }
    }
    if (runs.length > 1 && runs[0].axis === runs[runs.length - 1].axis) {
      const last = runs.pop()!;
      runs[0].value = (runs[0].value * runs[0].length + last.value * last.length) / (runs[0].length + last.length);
      runs[0].length += last.length;
    }
    if (runs.length < 4 || runs.length % 2 !== 0) return null;
    ringRuns.push(runs);
  }

  const uLines = clusterLines(ringRuns.flat().filter((run) => run.axis === 'u').map((run) => run.value));
  const vLines = clusterLines(ringRuns.flat().filter((run) => run.axis === 'v').map((run) => run.value));
  const snapped = ringRuns.map((runs) => runs.map((run, index) => {
    const next = runs[(index + 1) % runs.length];
    return run.axis === 'v'
      ? { u: uLines.get(next.value)!, v: vLines.get(run.value)! }
      : { u: uLines.get(run.value)!, v: vLines.get(next.value)! };
  }));
  // Snapped corner i sits where facades i and i+1 meet, so every original corner should be
  // near the snapped outline; one that is not was a facade the snap moved too far.
  const asLocal = (ring: Array<{ u: number; v: number }>) => ring.map(({ u, v }) => ({ x: u, z: v }));
  const snappedLocal = snapped.map(asLocal);
  for (const ring of rings) {
    for (const point of ring) {
      const { u, v } = toFrame(point);
      if (outlineDistance({ x: u, z: v }, snappedLocal) > SNAP_LIMIT) return null;
    }
  }

  const us = [...new Set(uLines.values())].sort((a, b) => a - b);
  const vs = [...new Set(vLines.values())].sort((a, b) => a - b);
  const columns = us.length - 1;
  const rows = vs.length - 1;
  if (columns < 1 || rows < 1 || columns * rows > MAX_GRID_CELLS) return null;
  const filled = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const centre = { x: (us[column] + us[column + 1]) / 2, z: (vs[row] + vs[row + 1]) / 2 };
      if (pointInFootprint(centre, snappedLocal)) filled[row * columns + column] = 1;
    }
  }
  const rectangles = mergeCells(filled, columns, rows);
  if (rectangles.length === 0 || rectangles.length > MAX_PIECES) return null;
  return rectangles.map(({ column, row, width, height }) => frameBox(
    us[column], us[column + width], vs[row], vs[row + height], angle,
  ));
}

/** The filled cells of a grid as rectangles: each run along a row, as tall as every row
 * below it repeats the same run. Not the fewest rectangles there are, but within a few of
 * it for the shapes buildings make, and linear in the cells. */
function mergeCells(filled: Uint8Array, columns: number, rows: number) {
  const used = new Uint8Array(filled.length);
  const rectangles: Array<{ column: number; row: number; width: number; height: number }> = [];
  const free = (column: number, row: number) => filled[row * columns + column] === 1 && used[row * columns + column] === 0;
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      if (!free(column, row)) continue;
      let width = 1;
      while (column + width < columns && free(column + width, row)) width += 1;
      let height = 1;
      while (row + height < rows) {
        let whole = true;
        for (let step = 0; step < width && whole; step += 1) whole = free(column + step, row + height);
        if (!whole) break;
        height += 1;
      }
      for (let r = row; r < row + height; r += 1) used.fill(1, r * columns + column, r * columns + column + width);
      rectangles.push({ column, row, width, height });
    }
  }
  return rectangles;
}

/** A box from its extent in a frame turned `angle` from the world's. */
function frameBox(u0: number, u1: number, v0: number, v1: number, angle: number): FootprintBox {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const u = (u0 + u1) / 2;
  const v = (v0 + v1) / 2;
  return { center: { x: u * cos - v * sin, z: u * sin + v * cos }, yaw: angle, halfWidth: (u1 - u0) / 2, halfDepth: (v1 - v0) / 2 };
}

/** Whether `box` stays inside the footprint all round, to within INSIDE_TOLERANCE: the
 * outline of the box that much smaller walked at two-metre steps, enough to find a facade
 * it crosses (the overlap of a box through a facade is at least as long as the facade is
 * far from its corner). Shrunk rather than measured against the outline, so the side on
 * the facade itself is inside rather than on it. */
function staysInside(box: FootprintBox, rings: readonly LocalPoint[][]): boolean {
  const cos = Math.cos(box.yaw);
  const sin = Math.sin(box.yaw);
  const halfWidth = Math.max(0, box.halfWidth - INSIDE_TOLERANCE);
  const halfDepth = Math.max(0, box.halfDepth - INSIDE_TOLERANCE);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({
    x: box.center.x + u * halfWidth * cos - v * halfDepth * sin,
    z: box.center.z + u * halfWidth * sin + v * halfDepth * cos,
  }));
  for (let side = 0; side < 4; side += 1) {
    const a = corners[side];
    const b = corners[(side + 1) % 4];
    const steps = Math.max(1, Math.ceil(distance(a, b) / 2));
    for (let step = 0; step <= steps; step += 1) {
      const point = { x: a.x + ((b.x - a.x) * step) / steps, z: a.z + ((b.z - a.z) * step) / steps };
      if (!pointInFootprint(point, rings)) return false;
    }
  }
  return true;
}

interface RingEdge { ring: number; index: number; a: LocalPoint; b: LocalPoint }

/** Distance along the ray from `origin` in `direction` to the first of `edges` it crosses,
 * passing over the edges `skip` names. A predicate rather than a filtered copy: this runs
 * twice per facade, and a copy of every edge each time is quadratic garbage per building. */
function rayReach(origin: LocalPoint, direction: LocalPoint, edges: readonly RingEdge[], skip: (edge: RingEdge) => boolean): number {
  let best = Infinity;
  for (const edge of edges) {
    if (skip(edge)) continue;
    const { a, b } = edge;
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const denominator = direction.x * ez - direction.z * ex;
    if (Math.abs(denominator) < 1e-12) continue;
    const ox = a.x - origin.x;
    const oz = a.z - origin.z;
    const t = (ox * ez - oz * ex) / denominator;
    const s = (ox * direction.z - oz * direction.x) / denominator;
    if (t > 1e-6 && s >= 0 && s <= 1 && t < best) best = t;
  }
  return best;
}

/**
 * A box behind every facade, outer face on it, reaching in as far as the building does
 * behind it (WALL_DEPTH at most): to the first facade or corner across the strip behind
 * it, so no wall comes out through another facade. In a convex footprint that is the far
 * side, and the walls between them fill it.
 *
 * Where two facades meet at a sharp corner (under 90 degrees inside) a wall the full
 * length of its facade would poke its inner corner out through the other one, so a wall
 * of depth d is cut back from that corner by d / tan(angle). One deep wall cut back like
 * that leaves the point of the corner hollow, so such a facade gets a stack of walls
 * instead, from WALL_SKIN deep up, each `1 + 1 / cos(angle)` times the last: a point in
 * the corner at depths a and b behind its two facades then always has a wall of one of
 * them between its depth and the corner's, so the stack leaves no hollow but the last
 * WALL_SKIN of the point.
 */
function wallBoxes(rings: readonly LocalPoint[][]): FootprintBox[] {
  const boxes: FootprintBox[] = [];
  const allEdges: RingEdge[] = [];
  rings.forEach((ring, ringIndex) => ring.forEach((point, index) => {
    allEdges.push({ ring: ringIndex, index, a: point, b: ring[(index + 1) % ring.length] });
  }));
  const corners = rings.flat();
  rings.forEach((ring, ringIndex) => {
    const count = ring.length;
    for (let index = 0; index < count; index += 1) {
      const previous = ring[(index + count - 1) % count];
      const a = ring[index];
      const b = ring[(index + 1) % count];
      const next = ring[(index + 2) % count];
      const length = distance(a, b);
      if (length < 0.1) continue;
      const along = { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
      // Into the building: whichever side of the facade's middle is inside the footprint.
      let inward = { x: -along.z, z: along.x };
      const middle = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      if (!pointInFootprint({ x: middle.x + inward.x * 0.02, z: middle.z + inward.z * 0.02 }, rings)) {
        inward = { x: along.z, z: -along.x };
      }
      // The neighbours are left to the corner cut below; any other facade, or any corner of
      // one, inside the strip behind this one limits how deep it may go.
      const neighbour = (edge: RingEdge) => edge.ring === ringIndex && (edge.index === index
        || edge.index === (index + count - 1) % count || edge.index === (index + 1) % count);
      let reach = Math.min(rayReach(a, inward, allEdges, neighbour), rayReach(b, inward, allEdges, neighbour));
      for (const corner of corners) {
        if (corner === a || corner === b) continue;
        const s = (corner.x - a.x) * along.x + (corner.z - a.z) * along.z;
        const t = (corner.x - a.x) * inward.x + (corner.z - a.z) * inward.z;
        if (s > 0 && s < length && t > 0) reach = Math.min(reach, t);
      }
      const depth = Math.max(MIN_WALL_DEPTH, Math.min(WALL_DEPTH, reach));
      // The inside angle at a corner, when the neighbour comes back over the strip behind
      // this facade (a sharp corner); PI / 2 otherwise, which cuts nothing.
      const cornerAngle = (corner: LocalPoint, from: LocalPoint, to: LocalPoint) => {
        const ux = from.x - corner.x;
        const uz = from.z - corner.z;
        const vx = to.x - corner.x;
        const vz = to.z - corner.z;
        if (vx * inward.x + vz * inward.z <= 0) return Math.PI / 2;
        const angle = Math.acos(Math.max(-1, Math.min(1, (ux * vx + uz * vz) / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1))));
        return Math.max(1e-3, Math.min(Math.PI / 2, angle));
      };
      const startAngle = cornerAngle(a, b, previous);
      const endAngle = cornerAngle(b, a, next);
      const cut = (angle: number) => (angle < Math.PI / 2 - 1e-3 ? 1 / Math.tan(angle) : 0);
      const startCut = cut(startAngle);
      const endCut = cut(endAngle);
      // Cut back at a sharp corner, a deeper wall is a shorter one: past half the depth at
      // which the cuts meet it only loses area, which the core and the other facades' walls
      // fill better.
      const fullDepth = startCut + endCut > 0 ? Math.min(depth, length / (2 * (startCut + endCut))) : depth;
      const wall = (wallDepth: number): FootprintBox | null => {
        const start = wallDepth * startCut;
        const end = length - wallDepth * endCut;
        if (end - start < 0.1) return null;
        const mid = (start + end) / 2;
        return {
          center: {
            x: a.x + along.x * mid + inward.x * (wallDepth / 2),
            z: a.z + along.z * mid + inward.z * (wallDepth / 2),
          },
          yaw: Math.atan2(along.z, along.x),
          halfWidth: (end - start) / 2,
          halfDepth: wallDepth / 2,
        };
      };
      // The checks above trust the outline to be a simple polygon, which the map does not
      // promise: a corner that crosses back over itself by a few centimetres lets a wall
      // through the facade beyond it. A wall that leaves the footprint is made shallower
      // until it does not.
      const lay = (wallDepth: number) => {
        for (let attempt = 0, tried = wallDepth; attempt < 6; attempt += 1, tried /= 2) {
          const box = wall(tried);
          if (box && staysInside(box, rings)) {
            boxes.push(box);
            return;
          }
        }
      };
      const sharpest = Math.min(startAngle, endAngle);
      // A corner so nearly square that the full wall's cut leaves less than a walker's
      // width of the point hollow needs no stack.
      if (depth * Math.max(startCut, endCut) <= WALL_SKIN) {
        lay(fullDepth);
        continue;
      }
      const ratio = 1 + 1 / Math.cos(sharpest);
      let layer = Math.min(WALL_SKIN, fullDepth);
      for (let stacked = 0; stacked < MAX_WALL_LAYERS && layer < fullDepth; stacked += 1) {
        lay(layer);
        layer *= ratio;
      }
      lay(fullDepth);
    }
  });
  return boxes;
}

interface BoxFrame { x: number; z: number; cos: number; sin: number; halfWidth: number; halfDepth: number }

const boxFrames = (boxes: readonly FootprintBox[]): BoxFrame[] => boxes.map((box) => ({
  x: box.center.x, z: box.center.z, cos: Math.cos(box.yaw), sin: Math.sin(box.yaw),
  halfWidth: box.halfWidth + 1e-6, halfDepth: box.halfDepth + 1e-6,
}));

function inFrame(x: number, z: number, frame: BoxFrame): boolean {
  const dx = x - frame.x;
  const dz = z - frame.z;
  return Math.abs(dx * frame.cos + dz * frame.sin) <= frame.halfWidth && Math.abs(-dx * frame.sin + dz * frame.cos) <= frame.halfDepth;
}

/** Whether (x, z) is inside one of `frames`. */
function inBoxes(x: number, z: number, frames: readonly BoxFrame[]): boolean {
  for (const frame of frames) if (inFrame(x, z, frame)) return true;
  return false;
}

/** Rectangles of CORE_CELL cells wholly inside the footprint, in its dominant frame, where
 * the walls do not already stand: the middle of a building too big or too crooked for its
 * walls to reach. Coarser cells if it would take too many. */
function coreBoxes(rings: readonly LocalPoint[][], angle: number, walls: readonly FootprintBox[]): FootprintBox[] {
  const frames = boxFrames(walls);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of rings[0]) {
    const u = point.x * cos + point.z * sin;
    const v = -point.x * sin + point.z * cos;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  // A warehouse's core is a few large cells: as fine a grid as a house's would be
  // thousands of cells, for a roof the walls nearly cover anyway.
  for (let cell = Math.max(CORE_CELL, Math.sqrt(((maxU - minU) * (maxV - minV)) / CORE_GRID_CELLS)); cell < 64; cell *= 2) {
    const columns = Math.floor((maxU - minU) / cell);
    const rows = Math.floor((maxV - minV) / cell);
    if (columns < 1 || rows < 1) return [];
    if (columns * rows > MAX_GRID_CELLS) continue;
    // Centred on the footprint's bounds, so the margin left over is the same on each side.
    const u0 = minU + ((maxU - minU) - columns * cell) / 2;
    const v0 = minV + ((maxV - minV) - rows * cell) / 2;
    const filled = new Uint8Array(columns * rows);
    const clearance = (cell * Math.SQRT2) / 2;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const u = u0 + (column + 0.5) * cell;
        const v = v0 + (row + 0.5) * cell;
        const centre = { x: u * cos - v * sin, z: u * sin + v * cos };
        // Most cells are inside the walls already, which is the cheapest thing to ask.
        const half = cell / 2;
        let covered = inBoxes(centre.x, centre.z, frames);
        for (let corner = 0; corner < 4 && covered; corner += 1) {
          const du = corner & 1 ? half : -half;
          const dv = corner & 2 ? half : -half;
          covered = inBoxes((u + du) * cos - (v + dv) * sin, (u + du) * sin + (v + dv) * cos, frames);
        }
        if (covered) continue;
        // Clear of every facade by half the cell's diagonal: the whole cell is inside.
        if (pointInFootprint(centre, rings) && outlineDistance(centre, rings) >= clearance) filled[row * columns + column] = 1;
      }
    }
    const rectangles = mergeCells(filled, columns, rows);
    if (rectangles.length <= MAX_CORE_PIECES) {
      return rectangles.map(({ column, row, width, height }) => frameBox(
        u0 + column * cell, u0 + (column + width) * cell, v0 + row * cell, v0 + (row + height) * cell, angle,
      ));
    }
  }
  return [];
}

/** `boxes` less every one that stands wholly inside another: square corners' walls inside
 * the full-depth wall of the facade across from them, mostly, each a body for nothing. */
function withoutContained(boxes: FootprintBox[]): FootprintBox[] {
  const frames = boxFrames(boxes.map((box) => ({ ...box, halfWidth: box.halfWidth + 0.01, halfDepth: box.halfDepth + 0.01 })));
  const dropped = new Uint8Array(boxes.length);
  return boxes.filter((box, index) => {
    const cos = Math.cos(box.yaw);
    const sin = Math.sin(box.yaw);
    for (let other = 0; other < boxes.length; other += 1) {
      if (other === index || dropped[other]) continue;
      let inside = true;
      for (let corner = 0; corner < 4 && inside; corner += 1) {
        const u = corner & 1 ? box.halfWidth : -box.halfWidth;
        const v = corner & 2 ? box.halfDepth : -box.halfDepth;
        inside = inFrame(box.center.x + u * cos - v * sin, box.center.z + u * sin + v * cos, frames[other]);
      }
      if (inside) {
        dropped[index] = 1;
        return false;
      }
    }
    return true;
  });
}

/** The boxes covering a footprint (outer ring first, then its courtyards), tightest way
 * first; empty when there is nothing to cover. */
export function coverFootprint(footprint: readonly LocalPoint[][]): FootprintCover {
  const rings = footprint.map(cleanRing).filter((ring) => ring.length >= 3 && polygonArea(ring) > 0.01);
  if (rings.length === 0) return { kind: 'walls', boxes: [] };
  if (rings.length === 1) {
    const rect = minAreaOrientedRect(rings[0]);
    const box = { center: rect.center, yaw: rect.angle, halfWidth: rect.halfWidth, halfDepth: rect.halfDepth };
    if (boxHugs(box, rings[0])) return { kind: 'box', boxes: [box] };
  }
  const angle = dominantFrame(rings[0]);
  const pieces = squarePieces(rings, angle);
  if (pieces) return { kind: pieces.length === 1 ? 'box' : 'pieces', boxes: pieces };
  const walls = withoutContained(wallBoxes(rings));
  return { kind: 'walls', boxes: [...walls, ...coreBoxes(rings, angle, walls)] };
}
