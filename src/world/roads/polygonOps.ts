/**
 * Polygon arithmetic for the road surface: widen a line into a strip, join strips into
 * one outline, grow and shrink an outline, cut one out of another.
 *
 * A thin layer over Clipper (clipperNative.ts, the library compiled to WebAssembly), and the
 * only file that calls it. The clipper works in integers, so everything crossing this boundary is local metres on the outside and
 * centimetres on the inside: a centimetre is under anything a road is drawn to, and whole
 * numbers are what make two tiles that clip the same strip agree on where it crosses the
 * edge between them (roadSurface.ts).
 *
 * `ClipPaths` is what the operations hand each other. It is deliberately opaque: rings in
 * no particular order, holes wound against their outlines. `toPolygons` is the way out.
 */
import { answeredPolygons } from './clipAnswers';
import {
  cleanToPaths,
  clipToExPolygons,
  clipToPaths,
  offsetToPaths,
  pathArea,
  type ClipKind,
  type ExPolygon,
  type IntPoint,
  type Paths,
} from './clipperNative';

import type { LocalPoint } from '@/world/types';
import { hypot2 } from '@/world/hypot';

/** One outline and the holes in it, metres, neither ring repeating its first point. */
export interface Polygon {
  outer: LocalPoint[];
  holes: LocalPoint[][];
}

export interface Box {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export type ClipPaths = ReadonlyArray<ReadonlyArray<IntPoint>>;

/** Clipper units per metre. */
const SCALE = 100;
/** For who measures ClipPaths themselves. */
export const CLIP_UNITS_PER_METER = SCALE;

/** How far a rounded corner's chords may stand off the true arc, in clipper units. Five
 * centimetres draws a 3m kerb radius as 17 chords a turn: round from a driver's seat, and
 * a third of the vertices two centimetres cost. */
const ARC_TOLERANCE = 5;

/** The same for a strip's round ends, which are a dead end's and nothing finer. */
const END_ARC_TOLERANCE = 10;

/** A bend of a strip sharper than this many half-widths out is cut square, not mitered to
 * a point: the clipper's own default, about 60 degrees between the two sides. */
const MITER_LIMIT = 2;

/** Vertices nearer than this to their neighbours' line are dropped from a finished outline
 * (clipper units): what an offset leaves along a straight, each one a triangle to draw. */
const CLEAN_DISTANCE = 1.5;

const toInt = (point: LocalPoint): IntPoint => ({ X: Math.round(point.x * SCALE), Y: Math.round(point.z * SCALE) });
const toLocal = (point: IntPoint): LocalPoint => ({ x: point.X / SCALE, z: point.Y / SCALE });

/**
 * Each line widened to a strip `halfWidth` either side of it, with round ends and mitered
 * bends, as a ribbon's are. Mitered rather than round: a road is drawn with a vertex every
 * metre or two round a curve, and a round join at each was most of the vertices the clipper
 * had to carry through every later step, for a bend nobody can see is not an arc.
 *
 * The strips of one call come back joined where they overlap (the offset ends in a union
 * of its own); strips of different widths are joined by `unionPaths`. A line with no
 * length (one point, or all its points the same) has no strip.
 */
export function bufferPolylines(
  lines: ReadonlyArray<readonly LocalPoint[]>,
  halfWidth: number,
  // Square across the line's last point instead of round past it: for a strip that has to
  // stop where something else begins.
  ends: 'round' | 'butt' = 'round',
): ClipPaths {
  if (!(halfWidth > 0)) return [];
  const paths: Paths = [];
  for (const line of lines) {
    const path: IntPoint[] = [];
    for (const point of line) {
      const next = toInt(point);
      const last = path[path.length - 1];
      if (!last || last.X !== next.X || last.Y !== next.Y) path.push(next);
    }
    if (path.length < 2) continue;
    paths.push(path);
  }
  if (paths.length === 0) return [];
  return offsetToPaths(paths, halfWidth * SCALE, {
    join: 'miter', end: ends === 'butt' ? 'openButt' : 'openRound', miterLimit: MITER_LIMIT, arcTolerance: END_ARC_TOLERANCE,
  });
}

/** Every path joined into the outlines of what they cover between them. */
export function unionPaths(paths: ClipPaths): ClipPaths {
  if (paths.length === 0) return [];
  return clipToPaths('union', paths, null);
}

/**
 * The outlines moved out by `delta` metres (in, if negative), corners rounded. Out and
 * back in by the same distance is a closing: gaps narrower than twice the distance are
 * gone and every inside corner has that radius, while a straight kerb is where it was.
 */
export function offsetPaths(paths: ClipPaths, delta: number): ClipPaths {
  if (paths.length === 0) return [];
  return offsetToPaths(paths, delta * SCALE, { join: 'round', end: 'closedPolygon', miterLimit: 2, arcTolerance: ARC_TOLERANCE });
}

/** What `subject` and `clip` both cover. */
export function intersectPaths(subject: ClipPaths, clip: ClipPaths): ClipPaths {
  if (subject.length === 0 || clip.length === 0) return [];
  return clipToPaths('intersection', subject, clip);
}

/** `subject` with everything `clip` covers taken out of it. */
export function differencePaths(subject: ClipPaths, clip: ClipPaths): ClipPaths {
  if (subject.length === 0) return [];
  if (clip.length === 0) return subject;
  return clipToPaths('difference', subject, clip);
}

const boxPath = (box: Box): Paths => [[
  { X: Math.round(box.minX * SCALE), Y: Math.round(box.minZ * SCALE) },
  { X: Math.round(box.maxX * SCALE), Y: Math.round(box.minZ * SCALE) },
  { X: Math.round(box.maxX * SCALE), Y: Math.round(box.maxZ * SCALE) },
  { X: Math.round(box.minX * SCALE), Y: Math.round(box.maxZ * SCALE) },
]];

/** The paths without the vertices an offset leaves along a straight. What two layers are
 * both cut from has to be cleaned before either is, or the kerb between them is two lines
 * a centimetre apart with the ground showing in the gap. */
export function cleanPaths(paths: ClipPaths): ClipPaths {
  return paths.length ? cleanToPaths(paths, CLEAN_DISTANCE) : paths;
}

/** What makes a hole small enough to fill (fillSmallHoles). */
export interface SmallHole {
  /** Square metres at most. */
  area: number;
  /** And fits in a square this many metres across. */
  extent: number;
  /** Unless it is rounder than this, 1 being a circle (4π·area / perimeter²)... */
  roundness: number;
  /** ...and bigger than this many square metres. */
  roundOver: number;
}

/** Whether a ring is a hole `small` fills. */
function isSmallRing(path: ClipPaths[number], area: number, small: SmallHole): boolean {
  if (area > small.area * SCALE * SCALE) return false;
  const extent = small.extent * SCALE;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let perimeter = 0;
  for (let at = 0; at < path.length; at += 1) {
    const point = path[at];
    const next = path[(at + 1) % path.length];
    perimeter += hypot2(next.X - point.X, next.Y - point.Y);
    if (point.X < minX) minX = point.X;
    if (point.X > maxX) maxX = point.X;
    if (point.Y < minY) minY = point.Y;
    if (point.Y > maxY) maxY = point.Y;
  }
  if (maxX - minX > extent || maxY - minY > extent) return false;
  return area <= small.roundOver * SCALE * SCALE || (4 * Math.PI * area) / (perimeter * perimeter) < small.roundness;
}

/** `isSmallRing` for a hole in metres: for a surface that has a question of its own to ask
 * of each hole before it goes. */
export function isSmallHole(hole: readonly LocalPoint[], small: SmallHole): boolean {
  const [path] = ringsToPaths([hole]);
  return isSmallRing(path, Math.abs(pathArea(path)), small);
}

/**
 * The paths without their small holes. Told from an outline by which way round it runs,
 * which the clipper keeps opposite for the two.
 */
export function fillSmallHoles(paths: ClipPaths, small: SmallHole): ClipPaths {
  if (paths.length < 2) return paths;
  // The largest ring is an outline, whichever way round the clipper happened to run them.
  let largest = 0;
  const areas = paths.map((path) => {
    const area = pathArea(path);
    if (Math.abs(area) > Math.abs(largest)) largest = area;
    return area;
  });
  const kept = paths.filter((path, index) => Math.sign(areas[index]) === Math.sign(largest)
    || !isSmallRing(path, Math.abs(areas[index]), small));
  return kept.length === paths.length ? paths : kept;
}

/**
 * The paths as outlines with their holes, in metres, cut to `box` if one is given: clipped
 * once more on the way, which is what sorts each hole under the outline it is in, and
 * cleaned of the vertices an offset leaves along a straight.
 */
export function toPolygons(paths: ClipPaths, box?: Box): Polygon[] {
  if (paths.length === 0) return [];
  const clip = box ? boxPath(box) : null;
  const polygons: Polygon[] = [];
  // Filed as one: the cleaned paths in between are as long as the answer.
  treePolygons(answeredPolygons(() => `cleaned,${CLEAN_DISTANCE}`, [paths, clip], () => (
    clipToExPolygons(clip ? 'intersection' : 'union', cleanToPaths(paths, CLEAN_DISTANCE), clip))), polygons);
  return polygons;
}

/**
 * `subject` with everything `clip` covers taken out, as outlines with their holes, and
 * nothing cleaned: a piece of ground cut this way has to meet the uncut ground beside it
 * vertex for vertex, and cleaning drops a vertex its neighbour keeps. `evenOdd` reads the
 * subject as rings whose winding nobody chose, as a map polygon's holes are: by non-zero,
 * a hole wound like its outline would be filled.
 */
export function differenceToPolygons(subject: ClipPaths, clip: ClipPaths, evenOdd = false): Polygon[] {
  if (subject.length === 0) return [];
  const polygons: Polygon[] = [];
  treePolygons(clipToExPolygons('difference', subject, clip, { subjectFill: evenOdd ? 'evenOdd' : 'nonZero' }), polygons);
  return polygons;
}

/**
 * Map polygons joined into what they cover between them, as outlines with their holes,
 * each vertex the input's own wherever it is one. The clipper rounds to the centimetre, and
 * a joined polygon whose shared edges moved by that much no longer meets the neighbour the
 * map drew along the same nodes: the two overlapped in hairlines, flush, and flickered
 * there. Only the points the join makes (where edges cross) are the clipper's.
 */
export function unionToPolygonsExact(polygons: readonly Polygon[]): Polygon[] {
  const exact = new Map<string, LocalPoint>();
  const paths: IntPoint[][] = [];
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (const point of ring) {
        const int = toInt(point);
        const key = `${int.X},${int.Y}`;
        if (!exact.has(key)) exact.set(key, point);
      }
    }
    paths.push(...(polygonPaths(polygon.outer, polygon.holes) as IntPoint[][]));
  }
  if (paths.length === 0) return [];
  const back = (point: IntPoint): LocalPoint => exact.get(`${point.X},${point.Y}`) ?? toLocal(point);
  const joined: Polygon[] = [];
  for (const { outer, holes } of clipToExPolygons('union', paths, null)) {
    if (outer.length < 3) continue;
    joined.push({ outer: outer.map(back), holes: holes.filter((hole) => hole.length >= 3).map((hole) => hole.map(back)) });
  }
  return joined;
}

/**
 * A map polygon's outline and holes as paths wound the way the clipper reads an outline
 * and its holes by non-zero: the outline one way round, each hole the other. A map's own
 * winding is whatever the tile's encoder and the projection to metres left it.
 */
export function polygonPaths(outer: readonly LocalPoint[], holes: ReadonlyArray<readonly LocalPoint[]> = []): ClipPaths {
  const wound = (ring: readonly LocalPoint[], positive: boolean) => {
    const path = ring.map(toInt);
    return (pathArea(path) >= 0) === positive ? path : path.reverse();
  };
  return [wound(outer, true), ...holes.map((hole) => wound(hole, false))];
}

/** Paths as rings in metres, each as it stands. */
export function pathsToRings(paths: ClipPaths): LocalPoint[][] {
  return paths.map((path) => path.map(toLocal));
}

/** Rings in metres as paths, each as it stands. */
export function ringsToPaths(rings: ReadonlyArray<readonly LocalPoint[]>): ClipPaths {
  return rings.map((ring) => ring.map(toInt));
}

/**
 * Each closed path cut to `box`, an edge at a time (Sutherland-Hodgman), without the
 * clipper: for an outline far larger than the box, a landuse polygon blanketing a
 * district, of which a tile wants only what crosses it. What is cut off is replaced by
 * runs along the box's own edges, which may lie on each other; nothing inside the box is
 * moved, so the path still has the same inside there.
 */
export function cutPathsToBox(paths: ClipPaths, box: Box): ClipPaths {
  const minX = Math.round(box.minX * SCALE);
  const maxX = Math.round(box.maxX * SCALE);
  const minY = Math.round(box.minZ * SCALE);
  const maxY = Math.round(box.maxZ * SCALE);
  const cut: IntPoint[][] = [];
  for (const path of paths) {
    let ring: ReadonlyArray<IntPoint> = path;
    // Each of the box's four sides in turn: keep what is on its inner side.
    for (let side = 0; side < 4 && ring.length >= 3; side += 1) {
      const vertical = side < 2;
      const limit = side === 0 ? minX : side === 1 ? maxX : side === 2 ? minY : maxY;
      const sign = side % 2 === 0 ? 1 : -1;
      const inside = (point: IntPoint) => sign * ((vertical ? point.X : point.Y) - limit) >= 0;
      const kept: IntPoint[] = [];
      let previous = ring[ring.length - 1];
      let previousInside = inside(previous);
      for (const point of ring) {
        const pointInside = inside(point);
        if (pointInside !== previousInside) {
          const along = vertical
            ? (limit - previous.X) / (point.X - previous.X)
            : (limit - previous.Y) / (point.Y - previous.Y);
          kept.push(vertical
            ? { X: limit, Y: Math.round(previous.Y + (point.Y - previous.Y) * along) }
            : { X: Math.round(previous.X + (point.X - previous.X) * along), Y: limit });
        }
        if (pointInside) kept.push(point);
        previous = point;
        previousInside = pointInside;
      }
      ring = kept;
    }
    if (ring.length >= 3) cut.push(ring as IntPoint[]);
  }
  return cut;
}

function treePolygons(tree: readonly ExPolygon[], into: Polygon[]): void {
  for (const { outer, holes } of tree) {
    if (outer.length < 3) continue;
    into.push({
      outer: outer.map(toLocal),
      holes: holes.filter((hole) => hole.length >= 3).map((hole) => hole.map(toLocal)),
    });
  }
}

/** Cell of the grid the subject's edges are looked up in by `curvesThatCut`, clipper units:
 * a few metres, so a cell holds a handful of a tile's kerb edges. */
const CUT_CELL = 400;

/** Twice the signed area of (a, b, c): exact, since every coordinate is a whole number of
 * centimetres well inside what a double holds exactly. */
function turn(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

/** Whether segments (a, b) and (c, d) meet, touching or overlapping included. */
function segmentsMeet(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): boolean {
  if (Math.max(ax, bx) < Math.min(cx, dx) || Math.max(cx, dx) < Math.min(ax, bx)
    || Math.max(ay, by) < Math.min(cy, dy) || Math.max(cy, dy) < Math.min(ay, by)) return false;
  const d1 = turn(cx, cy, dx, dy, ax, ay);
  const d2 = turn(cx, cy, dx, dy, bx, by);
  const d3 = turn(ax, ay, bx, by, cx, cy);
  const d4 = turn(ax, ay, bx, by, dx, dy);
  // Strictly either side both ways is a crossing; a zero is a touch, which the boxes above
  // already showed overlap, and a touch is kept: a curve through an outline's vertex cuts.
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return d1 === 0 || d2 === 0 || d3 === 0 || d4 === 0;
}

/**
 * The curves that cut the rings: the ones that cross or touch one of their edges, or lie
 * inside them. A curve that does neither has every ring wholly inside it or wholly outside,
 * so it cuts nothing; left in, it still costs both of `partitionPolygons`' clips a sweep of
 * every one of its edges. Landuse lies mostly beside the streets, so most contours a tile
 * is asked to cut along are of mounds the carriageway never goes up.
 */
export function curvesThatCut(rings: ReadonlyArray<ReadonlyArray<IntPoint>>, curves: ClipPaths): ClipPaths {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of rings) {
    for (const point of ring) {
      if (point.X < minX) minX = point.X;
      if (point.X > maxX) maxX = point.X;
      if (point.Y < minY) minY = point.Y;
      if (point.Y > maxY) maxY = point.Y;
    }
  }
  if (!(maxX >= minX)) return [];
  const columns = Math.floor((maxX - minX) / CUT_CELL) + 1;
  const rows = Math.floor((maxY - minY) / CUT_CELL) + 1;
  // Each edge as its four coordinates, and per cell the edges whose box meets it.
  const edges: number[] = [];
  const cells = new Map<number, number[]>();
  for (const ring of rings) {
    for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
      const a = ring[previous];
      const b = ring[index];
      const edge = edges.length;
      edges.push(a.X, a.Y, b.X, b.Y);
      const c0 = Math.floor((Math.min(a.X, b.X) - minX) / CUT_CELL);
      const c1 = Math.floor((Math.max(a.X, b.X) - minX) / CUT_CELL);
      const r0 = Math.floor((Math.min(a.Y, b.Y) - minY) / CUT_CELL);
      const r1 = Math.floor((Math.max(a.Y, b.Y) - minY) / CUT_CELL);
      for (let row = r0; row <= r1; row += 1) {
        for (let column = c0; column <= c1; column += 1) {
          const key = row * columns + column;
          const list = cells.get(key);
          if (list) list.push(edge);
          else cells.set(key, [edge]);
        }
      }
    }
  }
  /** Whether (x, y) is inside an odd number of the rings: inside an outline and out of its
   * holes. */
  const inside = (x: number, y: number): boolean => {
    let odd = false;
    for (let edge = 0; edge < edges.length; edge += 4) {
      const ax = edges[edge], ay = edges[edge + 1], bx = edges[edge + 2], by = edges[edge + 3];
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) odd = !odd;
    }
    return odd;
  };
  const crosses = (curve: ReadonlyArray<IntPoint>): boolean => {
    for (let index = 0, previous = curve.length - 1; index < curve.length; previous = index, index += 1) {
      const a = curve[previous];
      const b = curve[index];
      if (Math.max(a.X, b.X) < minX || Math.min(a.X, b.X) > maxX
        || Math.max(a.Y, b.Y) < minY || Math.min(a.Y, b.Y) > maxY) continue;
      // Only the cells inside the grid: a key built outside it would wrap onto another row.
      const c0 = Math.max(0, Math.floor((Math.min(a.X, b.X) - minX) / CUT_CELL));
      const c1 = Math.min(columns - 1, Math.floor((Math.max(a.X, b.X) - minX) / CUT_CELL));
      const r0 = Math.max(0, Math.floor((Math.min(a.Y, b.Y) - minY) / CUT_CELL));
      const r1 = Math.min(rows - 1, Math.floor((Math.max(a.Y, b.Y) - minY) / CUT_CELL));
      for (let row = r0; row <= r1; row += 1) {
        for (let column = c0; column <= c1; column += 1) {
          const list = cells.get(row * columns + column);
          if (!list) continue;
          for (const edge of list) {
            if (segmentsMeet(a.X, a.Y, b.X, b.Y, edges[edge], edges[edge + 1], edges[edge + 2], edges[edge + 3])) return true;
          }
        }
      }
    }
    return false;
  };
  const kept: Array<ClipPaths[number]> = [];
  for (const curve of curves) {
    if (curve.length < 3) continue;
    // Crossing nothing, a curve lies wholly inside the rings or wholly outside: one of its
    // points says which (and anything outside the rings' box cannot be inside).
    const p0 = curve[0];
    if (crosses(curve) || (p0.X >= minX && p0.X <= maxX && p0.Y >= minY && p0.Y <= maxY && inside(p0.X, p0.Y))) {
      kept.push(curve);
    }
  }
  return kept;
}

/**
 * The polygons cut along every one of `curves`, which are closed: the pieces between
 * them, none of which a curve crosses.
 *
 * Two clips do it for any number of curves. Crossing any one curve changes whether a
 * point is inside an odd or an even number of them, so the part of the polygons inside an
 * odd number and the part inside an even number are, between them, all of the polygons,
 * and every curve is a boundary between a piece of one and a piece of the other. Both
 * clips sweep the same edges, so they put the same points where a curve meets an outline.
 */
export function partitionPolygons(polygons: readonly Polygon[], allCurves: ClipPaths): Polygon[] {
  const job = partitionPolygonsJob(polygons, allCurves);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * Subject vertices times the vertices of the curves that cut them, past which the polygons
 * are cut into PARTITION_CELL squares first and each partitioned in a slice of its own.
 * The strictly-simple pass below is quadratic in the pieces, and one deck sheet over the
 * interchange west of Sergels torg (2,330 vertices, 762 cuts across its ways) took 110 ms
 * whole; a sidewalk tile is far under it.
 */
const PARTITION_WHOLE_WORK = 1_000_000;
/** Side of a partition cell, clipper units: a block or two. */
const PARTITION_CELL = 96 * SCALE;

/** `partitionPolygons` in slices, a cell at a time where the polygons are big enough to need
 * it. A cell's pieces meet the next cell's along the line between them, where both put the
 * same points: each is the same outline or curve edge crossing the same line. */
export function* partitionPolygonsJob(polygons: readonly Polygon[], allCurves: ClipPaths): Generator<void, Polygon[], void> {
  if (allCurves.length === 0) return polygons.slice();
  const subject: IntPoint[][] = [];
  for (const polygon of polygons) {
    subject.push(polygon.outer.map(toInt));
    for (const hole of polygon.holes) subject.push(hole.map(toInt));
  }
  const curves = curvesThatCut(subject, allCurves);
  const subjectVertices = subject.reduce((sum, ring) => sum + ring.length, 0);
  const curveVertices = curves.reduce((sum, curve) => sum + curve.length, 0);
  if (subjectVertices * curveVertices <= PARTITION_WHOLE_WORK) return yield* partitionSubject(subject, curves);

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const ring of subject) {
    for (const point of ring) {
      if (point.X < minX) minX = point.X;
      if (point.X > maxX) maxX = point.X;
      if (point.Y < minY) minY = point.Y;
      if (point.Y > maxY) maxY = point.Y;
    }
  }
  const pieces: Polygon[] = [];
  for (let y0 = minY; y0 < maxY; y0 += PARTITION_CELL) {
    for (let x0 = minX; x0 < maxX; x0 += PARTITION_CELL) {
      const x1 = Math.min(maxX, x0 + PARTITION_CELL);
      const y1 = Math.min(maxY, y0 + PARTITION_CELL);
      const cell = clipToPaths('intersection', subject, [[{ X: x0, Y: y0 }, { X: x1, Y: y0 }, { X: x1, Y: y1 }, { X: x0, Y: y1 }]]);
      if (!cell.length) continue;
      pieces.push(...yield* partitionSubject(cell, curvesThatCut(cell, curves)));
      yield;
    }
  }
  return pieces;
}

function* partitionSubject(subject: ClipPaths, curves: ClipPaths): Generator<void, Polygon[], void> {
  const pieces: Polygon[] = [];
  // With none left the difference is the polygons themselves, made strictly simple as
  // the pieces would have been: one sweep of their own edges.
  const kinds: ClipKind[] = curves.length ? ['intersection', 'difference'] : ['difference'];
  for (const kind of kinds) {
    treePolygons(clipToExPolygons(kind, subject, curves, {
      subjectFill: 'nonZero',
      clipFill: 'evenOdd',
      // A vertex on a straight run is kept: the piece across the curve has it too.
      preserveCollinear: true,
      // Two pieces that meet at one point, where two curves cross, come back as two: as one
      // outline pinched there, the triangulation ran triangles from one lobe into the other,
      // across the curve between them.
      strictlySimple: true,
    }), pieces);
    // Each clip walks everything over again: the two in one were up to 32 ms of a slowed frame.
    yield;
  }
  return wholeOf(subject, pieces);
}

/** Square metres a partition may be out by, from pieces rounded to the centimetre. */
const LOST_AREA = 0.25;

/**
 * The pieces of `subject` with whatever they leave out of it put back, uncut.
 *
 * Where several curves and the outline cross within a few centimetres the strictly simple
 * clip can give a piece its own outline again as a hole, and the piece beside it goes with
 * it: a hole the size of a car in the middle of a junction at Tegelbacken, seen through to
 * the ground 3 m below. Whatever was lost is what the good pieces do not cover.
 *
 * Where the outlines of two pieces touch at a corner it can also give the one the other for a
 * hole, outside its own outline: a triangle of road a hand wide and 4 m long at Gullmarsplan
 * was gone, and the piece could not be made out whole for what it was told to leave out.
 */
export function wholeOf(subject: ClipPaths, pieces: Polygon[]): Polygon[] {
  const strays: LocalPoint[][] = [];
  const sound = pieces.map((piece) => withoutStrayHoles(piece, strays)).filter((piece) => polygonArea(piece) > 0);
  if (strays.length) {
    const astray: Polygon[] = [];
    treePolygons(clipToExPolygons('intersection', subject, strays.flatMap((hole) => polygonPaths(hole)), { subjectFill: 'nonZero' }), astray);
    const laid = sound.flatMap(({ outer, holes }) => polygonPaths(outer, holes));
    sound.push(...differenceToPolygons(astray.flatMap(({ outer, holes }) => polygonPaths(outer, holes)), laid)
      .filter((piece) => polygonArea(piece) > LOST_AREA));
  }
  // Signed, so a hole's ring takes its own area off.
  let missing = Math.abs(subject.reduce((sum, ring) => sum + pathArea(ring), 0)) / SCALE ** 2;
  for (const piece of sound) missing -= polygonArea(piece);
  if (missing <= LOST_AREA) return sound;
  const laid = sound.flatMap(({ outer, holes }) => polygonPaths(outer, holes));
  sound.push(...differenceToPolygons(subject, laid).filter((piece) => polygonArea(piece) > LOST_AREA));
  return sound;
}

/** The piece without the holes that lie outside its outline, which go on `strays`. */
function withoutStrayHoles(piece: Polygon, strays: LocalPoint[][]): Polygon {
  if (piece.holes.length === 0) return piece;
  const box = boxAround(piece.outer);
  const inside = piece.holes.filter((hole) => {
    const own = boxAround(hole);
    const isInside = own.minX >= box.minX && own.maxX <= box.maxX && own.minZ >= box.minZ && own.maxZ <= box.maxZ;
    if (!isInside) strays.push(hole);
    return isInside;
  });
  return inside.length === piece.holes.length ? piece : { ...piece, holes: inside };
}

/** How far off an edge, metres, a corner of the piece beside it can lie: what rounding both
 * to the centimetre moves them. */
const CORNER_SLIP = 0.0075;
/** Centimetres either side of the origin a corner may be: past any world. */
const GRID_HALF = 2 ** 25;
/** Cell the corners are looked up in, metres. */
const CORNER_CELL = 4;

/**
 * The pieces with every corner of another that lies on an edge of theirs put into that edge.
 *
 * Where two cuts cross, the point is rounded to the centimetre, off both lines, and only the
 * pieces that have a corner there follow it: the piece whose edge runs past kept straight on,
 * and left a slit of half a centimetre the length of the lane, a line of light specks over
 * water. With the corner in both, their edges are the same edges.
 *
 * Two corners a centimetre apart are one point rounded twice, and are made one first: the
 * edges to the one and to the other left a slit between them just the same.
 */
export function withSharedCorners(pieces: readonly Polygon[]): Polygon[] {
  const keyOf = (column: number, row: number) => (column + GRID_HALF) * (2 * GRID_HALF) + row + GRID_HALF;
  const cells = new Map<number, LocalPoint[]>();
  /** By the centimetre a corner is at, the one it was made. */
  const known = new Map<number, LocalPoint>();
  const cornerAt = (point: LocalPoint): LocalPoint => {
    const column = Math.round(point.x * SCALE);
    const row = Math.round(point.z * SCALE);
    const own = known.get(keyOf(column, row));
    if (own) return own;
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const beside = known.get(keyOf(column + dx, row + dz));
        // Not one that was itself moved here from a centimetre further off.
        if (beside && Math.round(beside.x * SCALE) === column + dx && Math.round(beside.z * SCALE) === row + dz) {
          known.set(keyOf(column, row), beside);
          return beside;
        }
      }
    }
    known.set(keyOf(column, row), point);
    const key = keyOf(Math.floor(point.x / CORNER_CELL), Math.floor(point.z / CORNER_CELL));
    const cell = cells.get(key);
    if (cell) cell.push(point);
    else cells.set(key, [point]);
    return point;
  };
  const settled = (ring: readonly LocalPoint[]): LocalPoint[] => {
    const corners = ring.map(cornerAt);
    return corners.filter((point, index) => point !== corners[(index + 1) % corners.length]);
  };
  const settledPieces = pieces.map((piece) => ({ outer: settled(piece.outer), holes: piece.holes.map(settled) }));
  const shared = (ring: readonly LocalPoint[]): LocalPoint[] => {
    const out: LocalPoint[] = [];
    for (let index = 0; index < ring.length; index += 1) {
      const a = ring[index];
      const b = ring[(index + 1) % ring.length];
      out.push(a);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 2 * CORNER_SLIP) continue;
      const on: Array<{ along: number; point: LocalPoint }> = [];
      const [c0, c1] = [Math.floor((Math.min(a.x, b.x) - CORNER_SLIP) / CORNER_CELL), Math.floor((Math.max(a.x, b.x) + CORNER_SLIP) / CORNER_CELL)];
      const [r0, r1] = [Math.floor((Math.min(a.z, b.z) - CORNER_SLIP) / CORNER_CELL), Math.floor((Math.max(a.z, b.z) + CORNER_SLIP) / CORNER_CELL)];
      for (let column = c0; column <= c1; column += 1) {
        for (let row = r0; row <= r1; row += 1) {
          for (const point of cells.get(keyOf(column, row)) ?? []) {
            const along = ((point.x - a.x) * dx + (point.z - a.z) * dz) / length;
            if (along <= CORNER_SLIP || along >= length - CORNER_SLIP) continue;
            if (Math.abs((point.x - a.x) * dz - (point.z - a.z) * dx) / length <= CORNER_SLIP) on.push({ along, point });
          }
        }
      }
      if (on.length > 1) on.sort((p, q) => p.along - q.along);
      for (const { point } of on) out.push(point);
    }
    return out;
  };
  // A piece with nothing left of it stays, empty: one comes back for each that went in.
  return settledPieces.map(({ outer, holes }) => ({
    outer: shared(outer),
    holes: holes.filter((hole) => hole.length > 2).map(shared),
  }));
}

/** The box round a ring. */
function boxAround(ring: readonly LocalPoint[]): Box {
  const box: Box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const { x, z } of ring) {
    box.minX = Math.min(box.minX, x); box.maxX = Math.max(box.maxX, x);
    box.minZ = Math.min(box.minZ, z); box.maxZ = Math.max(box.maxZ, z);
  }
  return box;
}

/** `polygon` in two, cut across the middle of its longer side, with nothing cleaned: a piece
 * the triangulation cannot make out whole is simpler by half (roadSurfaceMesh.ts). */
export function halvesOf(polygon: Polygon): Polygon[] {
  const box = boxAround(polygon.outer);
  const middleX = Math.round((box.minX + box.maxX) * SCALE / 2) / SCALE;
  const middleZ = Math.round((box.minZ + box.maxZ) * SCALE / 2) / SCALE;
  const parts: Box[] = box.maxX - box.minX > box.maxZ - box.minZ
    ? [{ ...box, maxX: middleX }, { ...box, minX: middleX }]
    : [{ ...box, maxZ: middleZ }, { ...box, minZ: middleZ }];
  const halves: Polygon[] = [];
  const paths = polygonPaths(polygon.outer, polygon.holes);
  for (const part of parts) treePolygons(clipToExPolygons('intersection', paths, boxPath(part)), halves);
  return halves;
}

/** Cell of the grid an outline's segments are looked up in, metres. */
const OUTLINE_CELL = 4;

interface SegmentGrid {
  cells: Map<number, number[]>;
  /** Four numbers a segment: ax, az, bx, bz. */
  segments: number[];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  columns: number;
}

/** The polygons' outline segments filed in a grid, each in every cell within `reach` of
 * it; null with no outline. Cells are keyed within a box round every ring, so no key is
 * built outside it. */
function segmentGrid(polygons: readonly Polygon[], reach: number): SegmentGrid | null {
  const cells = new Map<number, number[]>();
  const segments: number[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (const point of ring) {
        if (point.x < minX) minX = point.x;
        if (point.x > maxX) maxX = point.x;
        if (point.z < minZ) minZ = point.z;
        if (point.z > maxZ) maxZ = point.z;
      }
    }
  }
  if (!(maxX >= minX)) return null;
  minX -= reach; minZ -= reach; maxX += reach; maxZ += reach;
  const columns = Math.floor((maxX - minX) / OUTLINE_CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / OUTLINE_CELL) + 1;
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const b = ring[(index + 1) % ring.length];
        const at = segments.length;
        segments.push(a.x, a.z, b.x, b.z);
        const fromColumn = Math.floor((Math.min(a.x, b.x) - reach - minX) / OUTLINE_CELL);
        const toColumn = Math.floor((Math.max(a.x, b.x) + reach - minX) / OUTLINE_CELL);
        const fromRow = Math.floor((Math.min(a.z, b.z) - reach - minZ) / OUTLINE_CELL);
        const toRow = Math.floor((Math.max(a.z, b.z) + reach - minZ) / OUTLINE_CELL);
        for (let row = Math.max(0, fromRow); row <= Math.min(rows - 1, toRow); row += 1) {
          for (let column = Math.max(0, fromColumn); column <= Math.min(columns - 1, toColumn); column += 1) {
            const key = row * columns + column;
            const filed = cells.get(key);
            if (filed) filed.push(at);
            else cells.set(key, [at]);
          }
        }
      }
    }
  }
  return { cells, segments, minX, minZ, maxX, maxZ, columns };
}

/** The squared distance from (x, z) to segment `at` of `segments`. */
function segmentDistanceSquared(segments: readonly number[], at: number, x: number, z: number): number {
  const ax = segments[at], az = segments[at + 1];
  const dx = segments[at + 2] - ax, dz = segments[at + 3] - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lengthSq)) : 0;
  return (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
}

/** The cell of `grid` holding (x, z), or undefined off its extent. */
function cellAt(grid: SegmentGrid, x: number, z: number): number[] | undefined {
  if (x < grid.minX || x > grid.maxX || z < grid.minZ || z > grid.maxZ) return undefined;
  return grid.cells.get(Math.floor((z - grid.minZ) / OUTLINE_CELL) * grid.columns + Math.floor((x - grid.minX) / OUTLINE_CELL));
}

/** Whether a point is within `reach` of the polygons' outlines, holes' included: a test
 * built once over a grid of their segments, for asking of many points. */
export function outlineProbe(polygons: readonly Polygon[], reach: number): (x: number, z: number) => boolean {
  const grid = segmentGrid(polygons, reach);
  if (!grid) return () => false;
  const reachSq = reach * reach;
  return (x, z) => {
    const cell = cellAt(grid, x, z);
    if (!cell) return false;
    for (const at of cell) if (segmentDistanceSquared(grid.segments, at, x, z) <= reachSq) return true;
    return false;
  };
}

/** A quarter turn in steps: a square slab laid at step 0 and at step TURN_STEPS lies the same. */
export const TURN_STEPS = 18;
const STEP = Math.PI / 2 / TURN_STEPS;
/** An outline that keeps its way for less than this many metres is a corner's rounding or the
 * nose of an island: what lies there goes by a longer side near it, if there is one no more
 * than CORNER_YIELDS metres further off. */
const STRAIGHT = 5;
const CORNER_YIELDS = 7;

/** Which way polygons' outlines run near a point, and how far off they are. */
export interface OutlineGuide {
  /** Metres to the nearest outline, holes' included; Infinity farther than the reach. */
  distanceAt(x: number, z: number): number;
  /** The way the outline a point lies along runs, in steps of a quarter turn from the x axis
   * (0 to TURN_STEPS - 1); -1 farther than the reach from any. */
  turnAt(x: number, z: number): number;
}

/** `OutlineGuide` over a grid of the outlines' segments, built once for asking of many points.
 * Segments `isCut` answers true for (a tile's own edge) are no side to lie along. */
export function outlineGuide(
  polygons: readonly Polygon[], reach: number, isCut: (a: LocalPoint, b: LocalPoint) => boolean = () => false,
): OutlineGuide {
  const grid = segmentGrid(polygons, reach);
  if (!grid) return { distanceAt: () => Infinity, turnAt: () => -1 };
  const { segments } = grid;
  /** By segment, in segmentGrid's own order: its turn, -1 for a cut, and whether it is short. */
  const turns: number[] = [];
  const isShort: boolean[] = [];
  for (const polygon of polygons) {
    for (const ring of [polygon.outer, ...polygon.holes]) {
      const first = turns.length;
      const lengths: number[] = [];
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const b = ring[(index + 1) % ring.length];
        const steps = Math.round(Math.atan2(b.z - a.z, b.x - a.x) / STEP);
        turns.push(isCut(a, b) ? -1 : ((steps % TURN_STEPS) + TURN_STEPS) % TURN_STEPS);
        lengths.push(hypot2(b.x - a.x, b.z - a.z));
      }
      // Sides that bend a step at a time are one long side: a street's own curve.
      const goesOn = (one: number, other: number) => {
        const from = turns[first + one], to = turns[first + other];
        const apart = Math.abs(from - to);
        return from >= 0 && to >= 0 && Math.min(apart, TURN_STEPS - apart) <= 1;
      };
      const count = ring.length;
      let start = 0;
      while (start < count && goesOn((start + count - 1) % count, start)) start += 1;
      // All of it one side: a circle in small steps.
      if (start === count) start = 0;
      for (let from = 0; from < count;) {
        let until = from + 1;
        let length = lengths[(start + from) % count];
        while (until < count && goesOn((start + until - 1) % count, (start + until) % count)) {
          length += lengths[(start + until) % count];
          until += 1;
        }
        for (; from < until; from += 1) isShort[first + (start + from) % count] = length < STRAIGHT;
      }
    }
  }
  return {
    distanceAt(x, z) {
      let best = reach * reach;
      let found = false;
      for (const at of cellAt(grid, x, z) ?? []) {
        const squared = segmentDistanceSquared(segments, at, x, z);
        if (squared > best) continue;
        best = squared;
        found = true;
      }
      return found ? Math.sqrt(best) : Infinity;
    },
    turnAt(x, z) {
      let best = Infinity;
      let turn = -1;
      for (const at of cellAt(grid, x, z) ?? []) {
        const segment = at / 4;
        if (turns[segment] < 0) continue;
        const distance = Math.sqrt(segmentDistanceSquared(segments, at, x, z));
        if (distance > reach) continue;
        const score = distance + (isShort[segment] ? CORNER_YIELDS : 0);
        if (score >= best) continue;
        best = score;
        turn = turns[segment];
      }
      return turn;
    },
  };
}

function ringArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    twice += a.x * b.z - b.x * a.z;
  }
  return Math.abs(twice) / 2;
}

/** Square metres the polygon covers: its outline's, less its holes'. */
export function polygonArea(polygon: Polygon): number {
  let area = ringArea(polygon.outer);
  for (const hole of polygon.holes) area -= ringArea(hole);
  return area;
}
