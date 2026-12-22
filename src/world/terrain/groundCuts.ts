/**
 * Holes in the ground where a road runs below it: a tunnel's cuttings (tunnelPlan.ts),
 * taken out of every layer laid on the ground as it is built.
 *
 * Cut out of the geometry, not hidden in a shader: a discard per ground pixel would be paid
 * on every frame everywhere, under software WebGL where the hilly world already runs at two
 * thirds of the flat one's rate, for a few dozen holes in a whole city. A triangle no cut
 * reaches is copied as it was, and a geometry no cut reaches is handed back untouched, so a
 * world with no tunnel in it is built exactly as before.
 */
import * as THREE from 'three';
import { differenceToPolygons, ringsToPaths, toPolygons, type ClipPaths, type Polygon } from '@/world/roads/polygonOps';
import { pointInPolygons } from '@/world/roads/roadSurface';
import { boundsOfPoints, boundsOverlap, createSpatialGrid, type Bounds } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea } from '@/world/types';

/** A cutting is tens of metres across and a ground cell 8 m: a cell a few of either. */
const CUT_CELL = 64;
/** Triangles clipped or copied between yields. */
const TRIANGLES_PER_SLICE = 2_000;
/** Below this XZ area a triangle is a wall standing on the ground (a landuse bank's side),
 * which no XZ outline can clip: it goes or stays whole. */
const VERTICAL_AREA = 1e-6;
/** The clipper works in centimetres: a clipped corner this near an original one is that
 * corner, put back exactly so it meets the uncut triangle beside it without a crack. */
const CORNER_SNAP = 0.011;

export interface GroundCuts {
  readonly paths: ClipPaths;
  readonly bounds: Bounds;
  contains(x: number, z: number): boolean;
  overlaps(box: Bounds): boolean;
  /** The cut outlines whose bounds meet `box`, as clipper paths. */
  pathsNear(box: Bounds): ClipPaths;
}

interface CutPiece {
  polygon: Polygon;
  bounds: Bounds;
  paths: ClipPaths;
}

export function createGroundCuts(paths: ClipPaths): GroundCuts | null {
  if (paths.length === 0) return null;
  const pieces: CutPiece[] = [];
  for (const polygon of toPolygons(paths)) {
    const bounds = boundsOfPoints(polygon.outer);
    if (bounds) pieces.push({ polygon, bounds, paths: ringsToPaths([polygon.outer, ...polygon.holes]) });
  }
  if (pieces.length === 0) return null;
  const bounds = { ...pieces[0].bounds };
  for (const piece of pieces) {
    bounds.minX = Math.min(bounds.minX, piece.bounds.minX);
    bounds.maxX = Math.max(bounds.maxX, piece.bounds.maxX);
    bounds.minZ = Math.min(bounds.minZ, piece.bounds.minZ);
    bounds.maxZ = Math.max(bounds.maxZ, piece.bounds.maxZ);
  }
  const grid = createSpatialGrid(pieces, (piece) => piece.bounds, { cellMeters: CUT_CELL });
  const point = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  return {
    paths,
    bounds,
    contains(x, z) {
      if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return false;
      point.minX = point.maxX = x;
      point.minZ = point.maxZ = z;
      return grid.anyNear(point, (piece) => boundsOverlap(piece.bounds, point) && pointInPolygons([piece.polygon], x, z));
    },
    overlaps(box) {
      return boundsOverlap(bounds, box) && grid.anyNear(box, (piece) => boundsOverlap(piece.bounds, box));
    },
    pathsNear(box) {
      const seen = new Set<CutPiece>();
      const near: Array<ClipPaths[number]> = [];
      grid.forEachNear(box, (piece) => {
        if (seen.has(piece) || !boundsOverlap(piece.bounds, box)) return;
        seen.add(piece);
        near.push(...piece.paths);
      });
      return near;
    },
  };
}

/** Where a geometry's vertex lies in the world's XZ, written into `out`. */
export type ToWorldXZ = (x: number, y: number, z: number, out: { x: number; z: number }) => void;

const identityXZ: ToWorldXZ = (x, _y, z, out) => {
  out.x = x;
  out.z = z;
};

/** A plane laid flat by a -90 degree turn about x and moved to the anchor, as the flat
 * world's ground and water fallback are: its local y runs along world -z. */
export function planeToWorld(anchorX: number, anchorZ: number): ToWorldXZ {
  return (x, y, _z, out) => {
    out.x = anchorX + x;
    out.z = anchorZ - y;
  };
}

class GrowableFloats {
  private data: Float32Array;
  private length = 0;
  constructor(capacity: number) {
    this.data = new Float32Array(capacity);
  }
  push(value: number): void {
    if (this.length === this.data.length) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = value;
  }
  finish(): Float32Array {
    return this.data.slice(0, this.length);
  }
}

export function* subtractCutsJob(
  geometry: THREE.BufferGeometry,
  cuts: GroundCuts,
  toWorld: ToWorldXZ = identityXZ,
): Generator<void, THREE.BufferGeometry, void> {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) return geometry;
  const world = new Float64Array(position.count * 2);
  const at = { x: 0, z: 0 };
  const box = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let vertex = 0; vertex < position.count; vertex += 1) {
    toWorld(position.getX(vertex), position.getY(vertex), position.getZ(vertex), at);
    world[vertex * 2] = at.x;
    world[vertex * 2 + 1] = at.z;
    box.minX = Math.min(box.minX, at.x);
    box.maxX = Math.max(box.maxX, at.x);
    box.minZ = Math.min(box.minZ, at.z);
    box.maxZ = Math.max(box.maxZ, at.z);
  }
  if (!cuts.overlaps(box)) return geometry;

  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const names = Object.keys(geometry.attributes);
  const sources = names.map((name) => geometry.getAttribute(name) as THREE.BufferAttribute);
  const slotCount = sources.length;
  const arrays = sources.map((source) => (source.normalized ? null : source.array));
  const itemSizes = sources.map((source) => source.itemSize);
  // Float32 growable buffers rather than number[]: the result is Float32 anyway, so the
  // values are bit-identical, without a boxed array of doubles per attribute per mesh.
  const outputs: GrowableFloats[] = names.map(() => new GrowableFloats(Math.max(64, count * 3)));
  let changed = false;

  const copyVertex = (vertex: number) => {
    for (let slot = 0; slot < slotCount; slot += 1) {
      const itemSize = itemSizes[slot];
      const arr = arrays[slot];
      const out = outputs[slot];
      if (arr) {
        const base = vertex * itemSize;
        for (let component = 0; component < itemSize; component += 1) out.push(arr[base + component]);
      } else {
        const source = sources[slot];
        for (let component = 0; component < itemSize; component += 1) out.push(source.getComponent(vertex, component));
      }
    }
  };
  /** A vertex at world (x, z) inside triangle (a, b, c), every attribute weighted by where. */
  const blendVertex = (a: number, b: number, c: number, x: number, z: number) => {
    const ax = world[a * 2], az = world[a * 2 + 1];
    const bx = world[b * 2], bz = world[b * 2 + 1];
    const cx = world[c * 2], cz = world[c * 2 + 1];
    const denominator = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    const wb = ((x - ax) * (cz - az) - (cx - ax) * (z - az)) / denominator;
    const wc = ((bx - ax) * (z - az) - (x - ax) * (bz - az)) / denominator;
    const wa = 1 - wb - wc;
    for (let slot = 0; slot < slotCount; slot += 1) {
      const itemSize = itemSizes[slot];
      const arr = arrays[slot];
      const out = outputs[slot];
      if (arr) {
        const baseA = a * itemSize;
        const baseB = b * itemSize;
        const baseC = c * itemSize;
        for (let component = 0; component < itemSize; component += 1) {
          out.push(arr[baseA + component] * wa + arr[baseB + component] * wb + arr[baseC + component] * wc);
        }
      } else {
        const source = sources[slot];
        for (let component = 0; component < itemSize; component += 1) {
          out.push(
            source.getComponent(a, component) * wa + source.getComponent(b, component) * wb + source.getComponent(c, component) * wc,
          );
        }
      }
    }
  };

  const triangleBox = { minX: 0, maxX: 0, minZ: 0, maxZ: 0 };
  for (let start = 0; start < count; start += 3) {
    if (start > 0 && start % (TRIANGLES_PER_SLICE * 3) === 0) yield;
    const a = index ? index.getX(start) : start;
    const b = index ? index.getX(start + 1) : start + 1;
    const c = index ? index.getX(start + 2) : start + 2;
    const ax = world[a * 2], az = world[a * 2 + 1];
    const bx = world[b * 2], bz = world[b * 2 + 1];
    const cx = world[c * 2], cz = world[c * 2 + 1];
    triangleBox.minX = Math.min(ax, bx, cx);
    triangleBox.maxX = Math.max(ax, bx, cx);
    triangleBox.minZ = Math.min(az, bz, cz);
    triangleBox.maxZ = Math.max(az, bz, cz);
    if (!cuts.overlaps(triangleBox)) {
      copyVertex(a);
      copyVertex(b);
      copyVertex(c);
      continue;
    }
    const signedArea = ((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2;
    if (Math.abs(signedArea) < VERTICAL_AREA) {
      if (cuts.contains((ax + bx + cx) / 3, (az + bz + cz) / 3)) {
        changed = true;
        continue;
      }
      copyVertex(a);
      copyVertex(b);
      copyVertex(c);
      continue;
    }
    const corners: LocalPoint[] = [{ x: ax, z: az }, { x: bx, z: bz }, { x: cx, z: cz }];
    const pieces = differenceToPolygons(ringsToPaths([corners]), cuts.pathsNear(triangleBox));
    const nearCorner = (point: LocalPoint) => corners.some((corner) => Math.abs(point.x - corner.x) < CORNER_SNAP && Math.abs(point.z - corner.z) < CORNER_SNAP);
    if (pieces.length === 1 && pieces[0].holes.length === 0 && pieces[0].outer.length === 3 && pieces[0].outer.every(nearCorner)) {
      // Untouched: the clipper hands the triangle back rounded to centimetres, and the exact
      // one is what its neighbours meet.
      copyVertex(a);
      copyVertex(b);
      copyVertex(c);
      continue;
    }
    changed = true;
    for (const piece of pieces) {
      const snap = (point: LocalPoint): LocalPoint => {
        for (const corner of corners) {
          if (Math.abs(point.x - corner.x) < CORNER_SNAP && Math.abs(point.z - corner.z) < CORNER_SNAP) return corner;
        }
        return point;
      };
      const contour = piece.outer.map(snap);
      const holes = piece.holes.map((hole) => hole.map(snap));
      const flat = [...contour, ...holes.flat()];
      const faces = THREE.ShapeUtils.triangulateShape(
        contour.map((point) => new THREE.Vector2(point.x, point.z)),
        holes.map((hole) => hole.map((point) => new THREE.Vector2(point.x, point.z))),
      );
      for (const face of faces) {
        const [p, q, r] = face.map((slot) => flat[slot]);
        const faceArea = ((q.x - p.x) * (r.z - p.z) - (r.x - p.x) * (q.z - p.z)) / 2;
        // Wound as the triangle it was cut from, so it faces the way the ground does.
        const order = Math.sign(faceArea) === Math.sign(signedArea) ? [p, q, r] : [p, r, q];
        for (const point of order) blendVertex(a, b, c, point.x, point.z);
      }
    }
  }
  if (!changed) return geometry;
  const result = new THREE.BufferGeometry();
  names.forEach((name, slot) => {
    const source = sources[slot];
    result.setAttribute(name, new THREE.BufferAttribute(outputs[slot].finish(), source.itemSize, source.normalized));
  });
  result.name = geometry.name;
  return result;
}

export function subtractCuts(geometry: THREE.BufferGeometry, cuts: GroundCuts, toWorld?: ToWorldXZ): THREE.BufferGeometry {
  const job = subtractCutsJob(geometry, cuts, toWorld);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** What is left of an area outside the cuts, as areas of their own: one, if the cuts miss
 * it, as it was. A piece's seams are dropped, since its rings are new; every edge of one is
 * a shore, the cut's included. */
export function subtractCutsFromArea<T extends WorldArea>(area: T, cuts: GroundCuts, options: { withoutHoles?: boolean } = {}): T[] {
  const bounds = area.rings[0] ? boundsOfPoints(area.rings[0]) : null;
  if (!bounds || !cuts.overlaps(bounds)) return [area];
  const near = cuts.pathsNear(bounds);
  if (near.length === 0) return [area];
  let pieces = differenceToPolygons(ringsToPaths(area.rings), near, true);
  if (options.withoutHoles) pieces = pieces.flatMap((piece) => withoutHoles(piece, HOLE_SPLITS));
  return pieces.map((piece, index) => ({
    ...area,
    id: `${area.id}:cut${index}`,
    rings: [piece.outer, ...piece.holes],
    seams: undefined,
  }));
}

/** How many times one piece may be split to open its holes: a park round a few cuttings. */
const HOLE_SPLITS = 12;

/**
 * `polygon` as outlines with no holes, the same ground between them: halved across its
 * first hole, at the middle of the hole's width, until none is left. A line through a hole
 * opens it into a notch on either side.
 *
 * A cutting wholly inside a park leaves the park a hole, and the park's mound is built from
 * its outline alone (terrainGeometry.ts: its cap, the lattice cells inside it, its banks),
 * so the lawn was laid back over the trench and only the parapets stood out of it.
 */
function withoutHoles(polygon: Polygon, splits: number): Polygon[] {
  if (polygon.holes.length === 0 || splits <= 0) return [polygon];
  const outer = boundsOfPoints(polygon.outer);
  const hole = boundsOfPoints(polygon.holes[0]);
  if (!outer || !hole) return [polygon];
  const middle = (hole.minX + hole.maxX) / 2;
  const pad = 1;
  const box = (minX: number, maxX: number): ClipPaths => ringsToPaths([[
    { x: minX, z: outer.minZ - pad }, { x: maxX, z: outer.minZ - pad }, { x: maxX, z: outer.maxZ + pad }, { x: minX, z: outer.maxZ + pad },
  ]]);
  const paths = ringsToPaths([polygon.outer, ...polygon.holes]);
  // Each half is the polygon less the other half: a difference, so nothing is cleaned and
  // the halves meet the uncut ground beside them vertex for vertex.
  const halves = [
    ...differenceToPolygons(paths, box(middle, outer.maxX + pad), true),
    ...differenceToPolygons(paths, box(outer.minX - pad, middle), true),
  ];
  return halves.flatMap((half) => withoutHoles(half, splits - 1));
}
