/**
 * The road-surface planner's messages to and from its workers (surfacePlan.worker.ts,
 * surfacePlanClient.ts), and the work a worker does with them.
 *
 * Packed into flat typed arrays and transferred rather than posted as objects: a tile's
 * outlines are thousands of points, and structured-cloning them as objects costs the main
 * thread most of what sending the tile away saved it. Packed as float64, so every
 * coordinate comes back the number it left as, and a tile planned in a worker is the tile
 * planned here.
 */
import type { LocalPoint } from '@/world/types';
import type { IntPoint } from './clipperNative';
import type { Box, ClipPaths, Polygon } from './polygonOps';
import { tileShapes, tileSidewalkJob, type SidewalkInputs, type SurfaceArea, type SurfaceLayer, type SurfaceWay, type TileShapes } from './roadSurface';

const LAYERS: readonly SurfaceLayer[] = ['carriageway', 'cobble', 'paved', 'gravel', 'cut', 'mouth', 'walk', 'ramp'];

/** Per run: half width, layer (its index in LAYERS), pavement, point count; then the
 * points of every run in turn, x then z. */
interface PackedRuns {
  meta: Float64Array;
  coords: Float64Array;
}

/** Polygon count, then per polygon its hole count, its outer ring's length and each
 * hole's; then every ring's points in that order, x then z. */
interface PackedPolygons {
  counts: Uint32Array;
  coords: Float64Array;
}

/** Path count, then each path's length; then every path's points, X then Y. */
interface PackedPaths {
  counts: Uint32Array;
  coords: Float64Array;
}

export interface PackedShapes {
  carriageway: PackedPolygons;
  cobble: PackedPolygons;
  gravel: PackedPolygons;
  closedCarriageway: PackedPaths;
}

/** A batch of one plan's tiles. */
export interface SurfacePlanRequest {
  kind: 'plan';
  id: number;
  /** The plan the batch is part of, which a cancel names. */
  plan: number;
  tiles: Array<{ box: Box; runs: PackedRuns }>;
}

/** A batch of one plan's tiles' sidewalks, planned from what the tile's shapes left. */
export interface SidewalkPlanRequest {
  kind: 'sidewalk';
  id: number;
  plan: number;
  tiles: Array<{ box: Box; runs: PackedRuns; areas: PackedPolygons; planted: PackedPolygons; closedCarriageway: PackedPaths }>;
}

/** Drops the plan's batches a worker has not started. */
export interface SurfacePlanCancel {
  kind: 'cancel';
  plan: number;
}

export type SurfaceWorkRequest = SurfacePlanRequest | SidewalkPlanRequest;

export type SurfacePlanMessage = SurfaceWorkRequest | SurfacePlanCancel;

export type SurfacePlanResponse =
  | { id: number; ok: true; shapes: PackedShapes[] }
  | { id: number; ok: true; sidewalks: PackedPolygons[] }
  | { id: number; ok: false; error: string };

/** Numbers a run has in `meta`: half-width, layer, pavement, points, and the half-width it
 * ends at, NaN for one that keeps its own. */
const RUN_META = 5;

export function packRuns(runs: readonly SurfaceWay[]): PackedRuns {
  let points = 0;
  for (const run of runs) points += run.points.length;
  const meta = new Float64Array(runs.length * RUN_META);
  const coords = new Float64Array(points * 2);
  let at = 0;
  for (let index = 0; index < runs.length; index += 1) {
    const run = runs[index];
    const from = index * RUN_META;
    meta[from] = run.halfWidth;
    meta[from + 1] = LAYERS.indexOf(run.layer);
    meta[from + 2] = run.pavement;
    meta[from + 3] = run.points.length;
    meta[from + 4] = run.endHalfWidth ?? NaN;
    for (const point of run.points) {
      coords[at++] = point.x;
      coords[at++] = point.z;
    }
  }
  return { meta, coords };
}

function unpackRuns({ meta, coords }: PackedRuns): SurfaceWay[] {
  const runs: SurfaceWay[] = [];
  let at = 0;
  for (let index = 0; index < meta.length; index += RUN_META) {
    const points: LocalPoint[] = [];
    for (let left = meta[index + 3]; left > 0; left -= 1) {
      points.push({ x: coords[at], z: coords[at + 1] });
      at += 2;
    }
    const run: SurfaceWay = { points, halfWidth: meta[index], layer: LAYERS[meta[index + 1]], pavement: meta[index + 2] };
    if (!Number.isNaN(meta[index + 4])) run.endHalfWidth = meta[index + 4];
    runs.push(run);
  }
  return runs;
}

function packPolygons(polygons: readonly Polygon[]): PackedPolygons {
  let countLength = 1;
  let points = 0;
  for (const polygon of polygons) {
    countLength += 2 + polygon.holes.length;
    points += polygon.outer.length;
    for (const hole of polygon.holes) points += hole.length;
  }
  const counts = new Uint32Array(countLength);
  const coords = new Float64Array(points * 2);
  let c = 0;
  let at = 0;
  const ring = (points: readonly LocalPoint[]) => {
    counts[c++] = points.length;
    for (const point of points) {
      coords[at++] = point.x;
      coords[at++] = point.z;
    }
  };
  counts[c++] = polygons.length;
  for (const polygon of polygons) {
    counts[c++] = polygon.holes.length;
    ring(polygon.outer);
    for (const hole of polygon.holes) ring(hole);
  }
  return { counts, coords };
}

function unpackPolygons({ counts, coords }: PackedPolygons): Polygon[] {
  const polygons: Polygon[] = [];
  let c = 0;
  let at = 0;
  const ring = (): LocalPoint[] => {
    const points: LocalPoint[] = [];
    for (let left = counts[c++]; left > 0; left -= 1) {
      points.push({ x: coords[at], z: coords[at + 1] });
      at += 2;
    }
    return points;
  };
  for (let left = counts[c++]; left > 0; left -= 1) {
    const holeCount = counts[c++];
    const outer = ring();
    const holes: LocalPoint[][] = [];
    for (let hole = 0; hole < holeCount; hole += 1) holes.push(ring());
    polygons.push({ outer, holes });
  }
  return polygons;
}

function packPaths(paths: ClipPaths): PackedPaths {
  let points = 0;
  for (const path of paths) points += path.length;
  const counts = new Uint32Array(1 + paths.length);
  const coords = new Float64Array(points * 2);
  counts[0] = paths.length;
  let at = 0;
  for (let index = 0; index < paths.length; index += 1) {
    const path = paths[index];
    counts[index + 1] = path.length;
    for (const point of path) {
      coords[at++] = point.X;
      coords[at++] = point.Y;
    }
  }
  return { counts, coords };
}

function unpackPaths({ counts, coords }: PackedPaths): IntPoint[][] {
  const paths: IntPoint[][] = [];
  let at = 0;
  for (let index = 1; index <= counts[0]; index += 1) {
    const path: IntPoint[] = [];
    for (let left = counts[index]; left > 0; left -= 1) {
      path.push({ X: coords[at], Y: coords[at + 1] });
      at += 2;
    }
    paths.push(path);
  }
  return paths;
}

export function packShapes(shapes: TileShapes): PackedShapes {
  return {
    carriageway: packPolygons(shapes.carriageway),
    cobble: packPolygons(shapes.cobble),
    gravel: packPolygons(shapes.gravel),
    closedCarriageway: packPaths(shapes.closedCarriageway),
  };
}

export function unpackShapes(packed: PackedShapes): TileShapes {
  return {
    carriageway: unpackPolygons(packed.carriageway),
    cobble: unpackPolygons(packed.cobble),
    gravel: unpackPolygons(packed.gravel),
    closedCarriageway: unpackPaths(packed.closedCarriageway),
  };
}

export function requestTransfers(request: SurfaceWorkRequest): Transferable[] {
  if (request.kind === 'sidewalk') {
    return request.tiles.flatMap(({ runs, areas, planted, closedCarriageway }) => [
      runs.meta.buffer, runs.coords.buffer, areas.counts.buffer, areas.coords.buffer, planted.counts.buffer, planted.coords.buffer,
      closedCarriageway.counts.buffer, closedCarriageway.coords.buffer,
    ]);
  }
  return request.tiles.flatMap(({ runs }) => [runs.meta.buffer, runs.coords.buffer]);
}

export function packSidewalkInputs(tile: SidewalkInputs): SidewalkPlanRequest['tiles'][number] {
  const packed = (planted: boolean) => packPolygons(tile.areas.filter((area) => !!area.clear === planted)
    .map((area) => ({ outer: [...area.outer], holes: area.holes.map((hole) => [...hole]) })));
  return {
    box: tile.box,
    runs: packRuns(tile.runs),
    areas: packed(false),
    planted: packed(true),
    closedCarriageway: packPaths(tile.closedCarriageway),
  };
}

export function unpackSidewalk(packed: PackedPolygons): Polygon[] {
  return unpackPolygons(packed);
}

export function responseTransfers(response: SurfacePlanResponse): Transferable[] {
  if (!response.ok) return [];
  if ('sidewalks' in response) return response.sidewalks.flatMap((polygons) => [polygons.counts.buffer, polygons.coords.buffer]);
  return response.shapes.flatMap((shapes) => [
    shapes.carriageway.counts.buffer, shapes.carriageway.coords.buffer,
    shapes.cobble.counts.buffer, shapes.cobble.coords.buffer,
    shapes.gravel.counts.buffer, shapes.gravel.coords.buffer,
    shapes.closedCarriageway.counts.buffer, shapes.closedCarriageway.coords.buffer,
  ]);
}

/** A worker's whole job: each tile's shapes or sidewalk, as the main thread would have made them. */
export function answerSurfacePlan(request: SurfaceWorkRequest): SurfacePlanResponse {
  try {
    if (request.kind === 'sidewalk') {
      return {
        id: request.id,
        ok: true,
        sidewalks: request.tiles.map(({ box, runs, areas, planted, closedCarriageway }) => {
          const all: SurfaceArea[] = [...unpackPolygons(areas), ...unpackPolygons(planted).map((area) => ({ ...area, clear: true as const }))];
          const job = tileSidewalkJob(unpackRuns(runs), all, unpackPaths(closedCarriageway), box);
          let step = job.next();
          while (!step.done) step = job.next();
          return packPolygons(step.value);
        }),
      };
    }
    return {
      id: request.id,
      ok: true,
      shapes: request.tiles.map(({ box, runs }) => packShapes(tileShapes(unpackRuns(runs), box))),
    };
  } catch (error) {
    return { id: request.id, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
