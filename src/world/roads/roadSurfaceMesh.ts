/**
 * The road surface's outlines (roadSurface.ts) as triangles lying on the ground.
 *
 * An outline is triangulated on its own vertices, which are the kerbs': a triangle of it
 * runs from one kerb to the other and as far along the road as the kerb is straight. The
 * ground under it is not a plane. Every landuse polygon stands a few centimetres to a
 * metre over the plane with a bank round it (terrain.ts), and a street crosses one every
 * block, so a surface with heights only at its own vertices ran through each bank between
 * two of them.
 *
 * So before it is triangulated the surface is cut into pieces along the lines the ground
 * bends on (`SurfaceGround.contoursIn`, the banks' contours), and each piece triangulated
 * by itself: no triangle then lies across a bend, and one with a height at each corner
 * lies on the ground between them. Cutting each triangle where its own edges crossed a
 * contour instead came to hundreds of triangles round a lawn's corner, and still left the
 * lawn's point showing through the one it ended inside.
 *
 * Heights are whatever frame `SurfaceGround` answers in. The world builds over the relief
 * and lets the lattice drape add the real ground (latticeDrape.ts), like every ground layer.
 */
import * as THREE from 'three';

import { halvesOf, partitionPolygonsJob, polygonArea, withSharedCorners, type Box, type ClipPaths, type Polygon } from './polygonOps';
import type { LocalPoint } from '@/world/types';

export interface SurfaceGround {
  /** The height the surface lies at over (x, z). */
  heightAt(x: number, z: number): number;
  /** The closed lines the ground bends along in the box (reliefContours.ts); none over
   * flat ground. */
  contoursIn(box: Box): ClipPaths;
}

/** Flat arrays of a surface: its vertices and the triangles. */
export interface SurfaceTriangles {
  x: number[];
  /** The ground's height at each vertex (SurfaceGround.heightAt). */
  y: number[];
  z: number[];
  /** Vertex indices, three a triangle. */
  indices: number[];
}

/**
 * How far the surface may lie under the ground, and how far over it, before a triangle is
 * split. What has to hold is that nothing shows through the surface, which the depth bias
 * covers to a few millimetres, and that it does not visibly float, which under the 3cm a
 * road stands over the ground anyway it does not.
 */
const BURY_TOLERANCE = 0.004;
const FLOAT_TOLERANCE = 0.02;

/** How closely a surface is fitted: how far under what it lies on it may be left, and how
 * far over it. */
export interface SurfaceFit {
  bury: number;
  float: number;
  /** Whether a fitted triangle left under what it lies on is raised to stand on it, as
   * the ground's are: nothing of the ground may show through a road. Not a deck's, which
   * has nothing under its top to show: raised, it stood a centimetre over the heights its
   * collision slab is built on (bridgeColliders.ts). */
  raise?: boolean;
  /** Whether its pieces are given each other's corners (withSharedCorners). A deck's are cut
   * by its ways, at any angle; the ground's by contours on the elevation grid, whose corners
   * both sides have already. */
  sharesCorners?: boolean;
}

/** Ground heights asked for between two yields of `triangulateOnGroundJob`: the work a
 * slice is measured in, since a flat tile's whole network is one piece and a few pieces a
 * slice was a whole tile's triangles, up to 40ms of them. */
const HEIGHTS_PER_YIELD = 1_200;

/** The ground's: a road may stand a little over a bank, never under it. */
const GROUND_FIT: SurfaceFit = { bury: BURY_TOLERANCE, float: FLOAT_TOLERANCE };

/** An edge shorter than this is not split, nor a triangle smaller than this at its middle:
 * under anything the ground can hide a bend in. */
const MIN_SPLIT_EDGE = 0.6;
const MIN_SPLIT_AREA = 0.3;
/** How far under the ground a fitted triangle may be left: what the depth bias covers. */
const LIFT_SLACK = 0.001;

/** A triangle lower than this over its longest edge, in plan, is three points in a line. */
const MIN_ALTITUDE = 0.005;
/** Such a triangle is drawn while its middle corner is within this height of the line between
 * the other two: any flap it makes is lower than that. */
const LEVEL_SLIVER = 0.002;
/** Times a triangle's pieces are split again: a guard, since each split halves an edge. */
const MAX_SPLIT_DEPTH = 9;

/** Square metres a piece's triangles may differ from it by; how many ways round one that
 * does is tried, by how much each, radians; and how many times it is then cut in two. */
const AREA_SLACK = 0.1;
const MAX_TURNS = 5;
const TURN = 1;
const ORIGIN = new THREE.Vector2();
const MAX_CUTS = 5;

/** Vertices are told apart to the centimetre the outlines are in (polygonOps.ts), within
 * this many of them either side of the origin. */
const GRID = 100;
const GRID_SPAN = 2 ** 25;

/** The box round the polygons' outlines. */
function boxOf(polygons: readonly Polygon[]): Box {
  const box: Box = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
  for (const polygon of polygons) {
    for (const point of polygon.outer) {
      if (point.x < box.minX) box.minX = point.x;
      if (point.x > box.maxX) box.maxX = point.x;
      if (point.z < box.minZ) box.minZ = point.z;
      if (point.z > box.maxZ) box.maxZ = point.z;
    }
  }
  return box;
}

/**
 * The polygons cut along the ground's bends and triangulated in plan, each vertex at the
 * ground's height. `box` is what the polygons lie in, a tile's own when they are a tile's:
 * two tiles then ask for the contours of the seam between them over the same margin.
 *
 * Cut along the contours, no triangle lies across a bend. One can still lie along one: on
 * the inside of a curve in a bank's contour, three corners on that contour span ground
 * that stands higher between them. So a triangle that is not level, or whose middle is off
 * the ground, has each edge split where the edge's own middle is off the ground. The
 * decision is the edge's, kept by its two ends, so both triangles on it, in whichever
 * piece or tile, split it alike and no crack opens.
 */
export function triangulateOnGround(
  polygons: readonly Polygon[],
  ground: SurfaceGround,
  box: Box = boxOf(polygons),
  fit: SurfaceFit = GROUND_FIT,
): SurfaceTriangles {
  const job = triangulateOnGroundJob(polygons, ground, box, fit);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `triangulateOnGround` in slices, for a surface too big for one: a deck of many ways. */
export function* triangulateOnGroundJob(
  polygons: readonly Polygon[],
  ground: SurfaceGround,
  box: Box = boxOf(polygons),
  // A deck is fitted to its own heights, which physics stands on, closer than a road is
  // to a bank (bridgeDecks.ts).
  fit: SurfaceFit = GROUND_FIT,
): Generator<void, SurfaceTriangles, void> {
  const x: number[] = [];
  const y: number[] = [];
  const z: number[] = [];
  const indices: number[] = [];
  if (polygons.length === 0) return { x, y, z, indices };
  let heights = 0;
  let heightsAtYield = 0;
  const heightAt = (hx: number, hz: number): number => {
    heights += 1;
    return ground.heightAt(hx, hz);
  };
  /** Whether a slice's worth of heights has been asked for since the last yield. */
  const due = (): boolean => {
    if (heights - heightsAtYield < HEIGHTS_PER_YIELD) return false;
    heightsAtYield = heights;
    return true;
  };
  /** How far off the ground a point of the surface is, in tolerances: over 1 is too far. */
  const offGround = (height: number, surface: number) => (height > surface
    ? (height - surface) / fit.bury
    : (surface - height) / fit.float);

  // One vertex a place: pieces either side of a contour share theirs.
  const byPlace = new Map<number, number>();
  const vertexAt = (vx: number, vz: number): number => {
    const key = (Math.round(vx * GRID) + GRID_SPAN) * (2 * GRID_SPAN) + Math.round(vz * GRID) + GRID_SPAN;
    const known = byPlace.get(key);
    if (known !== undefined) return known;
    x.push(vx);
    y.push(heightAt(vx, vz));
    z.push(vz);
    byPlace.set(key, x.length - 1);
    return x.length - 1;
  };

  const edgeKey = (a: number, b: number) => (a < b ? a * (2 * GRID_SPAN) + b : b * (2 * GRID_SPAN) + a);
  /** Per edge, by its two ends: the vertex its middle was split at, or -1 for none. */
  const middles = new Map<number, number>();
  /** Per edge, the ground at its middle, once asked: the last pass below asks again of
   * every edge the splitting kept, and on a deck sheet, whose ground is a blend of every
   * way near the point, asking twice was a third of what laying it cost. */
  const groundAtMiddles = new Map<number, number>();
  const groundAtMiddle = (a: number, b: number, key: number): number => {
    let ground = groundAtMiddles.get(key);
    if (ground === undefined) {
      ground = heightAt((x[a] + x[b]) / 2, (z[a] + z[b]) / 2);
      groundAtMiddles.set(key, ground);
    }
    return ground;
  };
  const middleOf = (a: number, b: number): number => {
    const key = edgeKey(a, b);
    const known = middles.get(key);
    if (known !== undefined) return known;
    let middle = -1;
    const dx = x[b] - x[a];
    const dz = z[b] - z[a];
    if (dx * dx + dz * dz > MIN_SPLIT_EDGE * MIN_SPLIT_EDGE
      && offGround(groundAtMiddle(a, b, key), (y[a] + y[b]) / 2) > 1) {
      middle = vertexAt((x[a] + x[b]) / 2, (z[a] + z[b]) / 2);
    }
    middles.set(key, middle);
    return middle;
  };

  /** Where in `indices` each triangle starts that was fitted to ground that is not level:
   * the ones the last pass below looks at again. */
  const fitted: number[] = [];
  /** The ground at each fitted triangle's middle, where it was asked for; NaN where not. */
  const fittedGround: number[] = [];
  const emit = (a: number, b: number, c: number, depth: number): void => {
    const area = ((z[b] - z[a]) * (x[c] - x[a]) - (x[b] - x[a]) * (z[c] - z[a])) / 2;
    if (!(area > 1e-7)) return;
    const mean = (y[a] + y[b] + y[c]) / 3;
    const level = Math.abs(y[a] - mean) < 0.002 && Math.abs(y[b] - mean) < 0.002 && Math.abs(y[c] - mean) < 0.002;
    const ground = area > MIN_SPLIT_AREA ? heightAt((x[a] + x[b] + x[c]) / 3, (z[a] + z[b] + z[c]) / 3) : NaN;
    const middleOff = area > MIN_SPLIT_AREA && offGround(ground, mean) > 1;
    // Nearly every triangle: level, on level ground.
    if (level && !middleOff) {
      indices.push(a, b, c);
      return;
    }
    if (depth >= MAX_SPLIT_DEPTH) {
      fitted.push(indices.length);
      fittedGround.push(ground);
      indices.push(a, b, c);
      return;
    }
    const ab = middleOf(a, b);
    const bc = middleOf(b, c);
    const ca = middleOf(c, a);
    const next = depth + 1;
    if (ab < 0 && bc < 0 && ca < 0) {
      if (!middleOff) {
        fitted.push(indices.length);
      fittedGround.push(ground);
        indices.push(a, b, c);
        return;
      }
      // Off the ground in the middle with every edge on it: a vertex there, which no
      // triangle beside this one has to follow.
      const middle = vertexAt((x[a] + x[b] + x[c]) / 3, (z[a] + z[b] + z[c]) / 3);
      emit(a, b, middle, next);
      emit(b, c, middle, next);
      emit(c, a, middle, next);
    } else if (ab >= 0 && bc >= 0 && ca >= 0) {
      emit(a, ab, ca, next);
      emit(ab, b, bc, next);
      emit(ca, bc, c, next);
      emit(ab, bc, ca, next);
    } else if (ab >= 0 && bc >= 0) {
      emit(ab, b, bc, next);
      emit(a, ab, bc, next);
      emit(a, bc, c, next);
    } else if (bc >= 0 && ca >= 0) {
      emit(bc, c, ca, next);
      emit(b, bc, ca, next);
      emit(b, ca, a, next);
    } else if (ca >= 0 && ab >= 0) {
      emit(ca, a, ab, next);
      emit(c, ca, ab, next);
      emit(c, ab, b, next);
    } else if (ab >= 0) {
      emit(a, ab, c, next);
      emit(ab, b, c, next);
    } else if (bc >= 0) {
      emit(b, bc, a, next);
      emit(bc, c, a, next);
    } else {
      emit(c, ca, b, next);
      emit(ca, a, b, next);
    }
  };

  const cut = yield* partitionPolygonsJob(polygons, ground.contoursIn(box));
  // A deck's own surface is let off its heights by more, and has no kerb for a flap to show on.
  const flap = fit.sharesCorners ? fit.float : LEVEL_SLIVER;
  const pieces = fit.sharesCorners ? withSharedCorners(cut) : cut;
  const contour: THREE.Vector2[] = [];
  const ids: number[] = [];
  const add = (ring: readonly LocalPoint[], into: THREE.Vector2[]) => {
    for (const point of ring) {
      into.push(new THREE.Vector2(point.x, point.z));
      ids.push(vertexAt(point.x, point.z));
    }
  };
  yield;
  // Pieces to cut in two and try again go on the end, with how often they have been cut.
  const queue = pieces.map((piece) => ({ piece, cut: 0 }));
  for (const { piece, cut } of queue) {
    if (piece.outer.length < 3) continue;
    if (due()) yield;
    contour.length = 0;
    ids.length = 0;
    const holes: THREE.Vector2[][] = [];
    add(piece.outer, contour);
    for (const hole of piece.holes) {
      if (hole.length < 3) continue;
      const ring: THREE.Vector2[] = [];
      add(hole, ring);
      holes.push(ring);
    }
    // An outline that touches itself, or a hole that touches it, is more than the
    // triangulation can always make out: it left a corner of the piece bare, water seen
    // through a bridge, or ran a triangle over the bay beside it. It goes by what lies
    // furthest to one side, so the same piece turned a little mostly comes out whole. Cutting
    // it is the last resort: the cut's own corners are on no neighbour's outline, and rounded
    // to the centimetre they left a slit along it.
    const whole = polygonArea(piece);
    let faces: number[][] = [];
    let isWhole = false;
    for (let turned = 0; turned < MAX_TURNS && !isWhole; turned += 1) {
      if (turned > 0) for (const ring of [contour, ...holes]) for (const point of ring) point.rotateAround(ORIGIN, TURN);
      faces = THREE.ShapeUtils.triangulateShape(contour, holes);
      let covered = 0;
      for (const [p, q, t] of faces) {
        const [a, b, c] = [ids[p], ids[q], ids[t]];
        covered += Math.abs((x[b] - x[a]) * (z[c] - z[a]) - (z[b] - z[a]) * (x[c] - x[a])) / 2;
      }
      isWhole = Math.abs(covered - whole) <= AREA_SLACK;
    }
    if (!isWhole && cut < MAX_CUTS) {
      for (const half of halvesOf(piece)) queue.push({ piece: half, cut: cut + 1 });
      continue;
    }
    for (const face of faces) {
      if (due()) yield;
      const a = ids[face[0]], b = ids[face[1]], c = ids[face[2]];
      const turn = (x[b] - x[a]) * (z[c] - z[a]) - (z[b] - z[a]) * (x[c] - x[a]);
      // Three points of one straight run of an outline make a triangle with no area in
      // plan, which is how the triangulation takes in the middle one. Where that run
      // crosses a bank the middle one is off the line between the other two in height, and
      // the triangle stood on edge along the kerb as a flap. Left out, the triangle beside it
      // has the run's two ends for an edge, and is split along it like any other that
      // crosses a bank.
      // Where the three are in line, level or on one grade, it is kept: the run may be off
      // straight by millimetres, or go across the road from kerb to kerb, and without it that
      // is a slit in the asphalt, seen as a row of light specks. Bridges on a grade had
      // hundreds of metres of them.
      const [ab, bc, ca] = [
        (x[b] - x[a]) ** 2 + (z[b] - z[a]) ** 2,
        (x[c] - x[b]) ** 2 + (z[c] - z[b]) ** 2,
        (x[a] - x[c]) ** 2 + (z[a] - z[c]) ** 2,
      ];
      const longest = Math.max(ab, bc, ca);
      if (turn * turn < MIN_ALTITUDE * MIN_ALTITUDE * longest) {
        const [from, to, middle, along] = ab === longest ? [a, b, c, ca] : bc === longest ? [b, c, a, ab] : [c, a, b, bc];
        const onLine = y[from] + (y[to] - y[from]) * Math.sqrt(along / longest);
        if (Math.abs(y[middle] - onLine) > flap) continue;
      }
      // Wound to face up whichever way the outline ran.
      if (turn < 0) emit(a, b, c, 0);
      else emit(a, c, b, 0);
    }
  }

  // Fitted is not over: a triangle no longer worth splitting can still lie a centimetre
  // or three under a bank's shoulder, and the depth bias that keeps a road in front of
  // the ground it lies on is worth a millimetre. So each one is raised, by its corners, to
  // stand on the ground at the middle of each of its edges and at its own middle. Raising
  // only ever clears more, so one pass in any order holds. A corner on the box's own edge
  // is left where it is: the tile across the seam has it too, and has to agree.
  const onSeam = (index: number) => Math.abs(x[index] - box.minX) < 1e-6 || Math.abs(x[index] - box.maxX) < 1e-6
    || Math.abs(z[index] - box.minZ) < 1e-6 || Math.abs(z[index] - box.maxZ) < 1e-6;
  const raise = (corners: readonly number[], by: number) => {
    let free = 0;
    for (const corner of corners) if (!onSeam(corner)) free += 1;
    if (free === 0) return;
    // What the fixed corners cannot give, the free ones make up.
    const each = by * corners.length / free;
    for (const corner of corners) if (!onSeam(corner)) y[corner] += each;
  };
  const corners3 = [0, 0, 0];
  const corners2 = [0, 0];
  for (let triangle = 0; fit.raise !== false && triangle < fitted.length; triangle += 1) {
    if (due()) yield;
    const at = fitted[triangle];
    const a = indices[at], b = indices[at + 1], c = indices[at + 2];
    for (let edge = 0; edge < 3; edge += 1) {
      const p = edge === 0 ? a : edge === 1 ? b : c;
      const q = edge === 0 ? b : edge === 1 ? c : a;
      const under = groundAtMiddle(p, q, edgeKey(p, q)) - (y[p] + y[q]) / 2;
      if (under > LIFT_SLACK) { corners2[0] = p; corners2[1] = q; raise(corners2, under); }
    }
    const known = fittedGround[triangle];
    const middle = Number.isNaN(known) ? heightAt((x[a] + x[b] + x[c]) / 3, (z[a] + z[b] + z[c]) / 3) : known;
    const under = middle - (y[a] + y[b] + y[c]) / 3;
    if (under > LIFT_SLACK) { corners3[0] = a; corners3[1] = b; corners3[2] = c; raise(corners3, under); }
  }
  return { x, y, z, indices };
}

/** What has been cut for each tile so far, by layer, with the ground it was cut on. Held
 * by the tile, so it lasts exactly as long as the tile's own plan does (roadSurface.ts's
 * cache): a tile handed from one snapshot to the next brings its triangles with it. */
const kept = new WeakMap<object, Map<string, { signature: number; triangles: SurfaceTriangles }>>();

/**
 * `triangulateOnGround` for one tile's polygons, once: asked again for the same tile and
 * layer over the same ground (`groundSignature`), it answers with what it cut the first
 * time. A streamed snapshot has the same roads on the same ground as the last one nearly
 * everywhere.
 */
export function tileTriangles(
  tile: { box: Box },
  layer: string,
  polygons: readonly Polygon[],
  ground: SurfaceGround,
  groundSignature: number,
): SurfaceTriangles {
  const job = tileTrianglesJob(tile, layer, polygons, ground, groundSignature);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `tileTriangles` in slices. */
export function* tileTrianglesJob(
  tile: { box: Box },
  layer: string,
  polygons: readonly Polygon[],
  ground: SurfaceGround,
  groundSignature: number,
): Generator<void, SurfaceTriangles, void> {
  let layers = kept.get(tile);
  if (!layers) {
    layers = new Map();
    kept.set(tile, layers);
  }
  const known = layers.get(layer);
  if (known && known.signature === groundSignature) return known.triangles;
  const triangles = yield* triangulateOnGroundJob(polygons, ground, tile.box);
  layers.set(layer, { signature: groundSignature, triangles });
  return triangles;
}

/** Several tiles' triangles as one. */
export function mergedTriangles(parts: readonly SurfaceTriangles[]): SurfaceTriangles {
  if (parts.length === 1) return parts[0];
  const merged: SurfaceTriangles = { x: [], y: [], z: [], indices: [] };
  for (const part of parts) {
    const base = merged.x.length;
    for (let index = 0; index < part.x.length; index += 1) {
      merged.x.push(part.x[index]);
      merged.y.push(part.y[index]);
      merged.z.push(part.z[index]);
    }
    for (let index = 0; index < part.indices.length; index += 1) merged.indices.push(part.indices[index] + base);
  }
  return merged;
}

/**
 * The polygons as one geometry on the ground, carrying the road shader's attributes as an
 * unpainted surface with no width of its own (roadStyle.ts): no markings, tracks or camber,
 * which are a ribbon's. Null when there is nothing to draw.
 */
export function buildSurfaceGeometry(polygons: readonly Polygon[], ground: SurfaceGround): THREE.BufferGeometry | null {
  return surfaceGeometry(triangulateOnGround(polygons, ground));
}

/** `triangles` as a geometry with the road shader's attributes; null when there are none.
 * `outAt` is how far toward its edge a place on it is, 0 to 1 (gravelEdges.ts). */
export function surfaceGeometry(
  { x, y, z, indices }: SurfaceTriangles,
  outAt?: (x: number, z: number) => number,
): THREE.BufferGeometry | null {
  if (indices.length === 0) return null;
  const count = x.length;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const roadUVs = new Float32Array(count * 3);
  const roadSides = new Float32Array(count * 3);
  const paint = new Float32Array(count * 3);
  for (let index = 0; index < count; index += 1) {
    const at = index * 3;
    positions[at] = x[index];
    positions[at + 1] = y[index];
    positions[at + 2] = z[index];
    normals[at + 1] = 1;
    // Opaque to its edge (z), on no side of any centreline (y).
    if (outAt) roadUVs[at + 1] = outAt(x[index], z[index]);
    roadUVs[at + 2] = 1;
    roadSides[at + 1] = 1;
    // Unpainted, at its style's own shade.
    paint[at + 2] = 1;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('aRoadUV', new THREE.BufferAttribute(roadUVs, 3));
  geometry.setAttribute('aRoadSide', new THREE.BufferAttribute(roadSides, 3));
  geometry.setAttribute('aRoadPaint', new THREE.BufferAttribute(paint, 3));
  geometry.setIndex(count > 65_535 ? new THREE.BufferAttribute(new Uint32Array(indices), 1) : new THREE.BufferAttribute(new Uint16Array(indices), 1));
  // The banks tilt it; over flat ground this is the up it was given.
  geometry.computeVertexNormals();
  return geometry;
}
