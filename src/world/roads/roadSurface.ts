/**
 * The road network as surfaces rather than strips: every way on the ground widened to its
 * width and joined with the others into one outline.
 *
 * Each way used to be a ribbon of its own, and a junction was whatever its ribbons made
 * where they overlapped: square ends, corners at right angles, a wide road's lip past a
 * narrow one's kerb, one way's edge line across the lane it merges into. Everything that
 * made that read as a network was a patch over one arrangement of overlapping ribbons
 * (junction fans, fills between ways side by side, paint fades, shade ramps, a draw order
 * per road), and every arrangement the map had that the patches did not was a seam.
 *
 * Joined, there is no overlap to patch. The outline is then *closed*: grown by
 * CLOSE_RADIUS and shrunk by the same. A kerb that was straight is back where it was. An
 * inside corner, which is what every junction is made of, comes back with that radius; a
 * gap narrower than twice it does not come back at all, and that is the gore where a slip
 * road joins, the sliver between a roundabout's arm and its ring, the seam between the two
 * carriageways of a divided road and the outside of a bend between two ways. None of them
 * is a case here.
 *
 * Planned a tile at a time, so no slice of a build is longer than one tile's clipping, and
 * a tile takes only the stretches of each way that can reach it. Two tiles clip the same
 * strips against the same line in whole centimetres (polygonOps.ts), so they put the same
 * vertices on the edge they share.
 *
 * Pure geometry: no three.js, and nothing about heights. roadSurfaceMesh.ts lays the
 * outlines on the ground.
 */
import {
  bufferPolylines,
  cleanPaths,
  differencePaths,
  fillSmallHoles,
  offsetPaths,
  outlineProbe,
  pathsToRings,
  polygonArea,
  polygonPaths,
  ringsToPaths,
  toPolygons,
  unionPaths,
  type Box,
  type ClipPaths,
  type Polygon,
  type SmallHole,
} from './polygonOps';
import { kerbDropsFor, type KerbDrop } from './kerbDrops';
import type { BakedTileShapes, PlannedShapes, SurfaceBake } from './surfaceBake';
import type { LocalPoint } from '@/world/types';

/** A tile's side, metres. Measured on the Nacka snapshot: 128m tiles clip in about 2ms at
 * the median and 7ms at the 95th percentile; at 64m the worst tile halves and the build
 * does a third more work in total, the padded margins overlapping. */
export const SURFACE_TILE = 128;

/** The radius an inside corner of the carriageway is rounded to, and half the widest gap
 * between two ways that is paved over: the two are one number, since a corner is rounded
 * by filling what a disc this size cannot get into. A kerb radius at a Stockholm side
 * street is 3-6m, but at 3 a median six metres wide, with its lamps and its trees, was
 * paved; at 2.5 one of five metres is the widest that goes. */
export const CLOSE_RADIUS = 2.5;

/**
 * A hole in the carriageway like this is paved over: the triangle of kerb a slip lane
 * leaves in the mouth of a junction, the sliver between two links of a signalled box. The
 * map draws every one of them, and a junction made of five strips of road round four
 * scraps of island is harder to read and to drive than the one junction it is.
 *
 * An island a roundabout goes round is not a scrap, and is told by its shape: it is as
 * round as the ring is, where what a slip lane cuts off is a triangle with its corners
 * taken off (measured: 0.88 against 0.99 or better). The median of a divided road is too
 * long to be either. The extent is also what a tile has to see of the ways round itself
 * (reachOf), so that two tiles either side of an island agree on whether it is one.
 */
export const ISLAND: SmallHole = { area: 120, extent: 16, roundness: 0.95, roundOver: 12 };

/** The same for paths: enough to round where two meet, not enough to pave the lawn
 * between two that run side by side. */
const PATH_CLOSE_RADIUS = 1;

/**
 * What a way is laid as. `carriageway` is anything driven on, every class in one surface.
 * `paved` is a city footway, which is part of the sidewalk. `gravel` is a path.
 */
/** `cut` draws nothing: it is where a sidewalk must not go, the first metres of a road
 * where it leaves the ground (surfaceWays.ts), laid square across from that line. `mouth`
 * is where neither the carriageway nor its sidewalk goes: the first metres of a hidden way
 * a street runs into (a building passage, a sunken road), so the street ends square at its
 * mouth rather than in a round end out over it (surfaceWays.ts' passageMouths). `walk` draws
 * nothing either: it is a zebra crossing's walking line, where the kerb comes down to the
 * road (kerbDrops.ts). */
export type SurfaceLayer = 'carriageway' | 'cobble' | 'paved' | 'gravel' | 'cut' | 'mouth' | 'walk' | 'narrow' | 'ramp';

/** One way, or one stretch of one, as the planner sees it. */
export interface SurfaceWay {
  points: readonly LocalPoint[];
  halfWidth: number;
  /** Half-width at its last point, for a stretch that draws in along itself
   * (widthTapers.ts); the same all the way when absent. */
  endHalfWidth?: number;
  layer: SurfaceLayer;
  /** How far a sidewalk reaches beyond each kerb, metres; 0 for none. Only read on a
   * carriageway or cobble street. */
  pavement: number;
}

/**
 * A paved area the map draws as a polygon (WorldPlaza): a square, laid as part of the
 * sidewalk. Joined into it and closed with it, so where a square meets a pavement the two
 * are one paving with a rounded corner, and the carriageway is cut out of it with a kerb
 * like any pavement's.
 */
export interface SurfaceArea {
  outer: readonly LocalPoint[];
  holes: ReadonlyArray<readonly LocalPoint[]>;
}

export interface SurfaceTile {
  box: Box;
  carriageway: Polygon[];
  cobble: Polygon[];
  gravel: Polygon[];
}

/**
 * Tiles kept from one plan to the next. A world streams a new snapshot every few hundred
 * metres, and nearly every tile of it has the same ways in it as the last one did: such a
 * tile is handed over as it was, its sidewalk with it, and only the tiles at the edge of
 * what is loaded are clipped again.
 */
export interface SurfaceTileCache {
  tiles: Map<string, { signature: number; tile: SurfaceTile }>;
}

export function createSurfaceTileCache(): SurfaceTileCache {
  return { tiles: new Map() };
}

/** Tiles a cache holds before the ones longest unused go: a few snapshots' worth. */
const CACHE_LIMIT = 3_000;

/** A number that differs when a tile's runs or areas do: every run's width, layer and
 * pavement and every one of its points, every area's. Not a proof of equality, a hash; the
 * ways are the same objects' coordinates from one snapshot to the next, so equal runs hash
 * equal exactly. */
function signatureOf(runs: readonly SurfaceWay[], areas: readonly SurfaceArea[]): number {
  let hash = 2_166_136_261;
  const mix = (value: number) => { hash = Math.imul(hash ^ (Math.round(value * 100) | 0), 16_777_619) >>> 0; };
  for (const run of runs) {
    mix(run.halfWidth);
    if (run.endHalfWidth !== undefined) mix(run.endHalfWidth);
    mix(run.pavement);
    mix(run.layer.length);
    mix(run.points.length);
    for (const point of run.points) { mix(point.x); mix(point.z); }
  }
  for (const area of areas) {
    for (const ring of [area.outer, ...area.holes]) {
      mix(ring.length);
      for (const point of ring) { mix(point.x); mix(point.z); }
    }
  }
  return hash;
}

interface PlannedTile extends SurfaceTile {
  /** The stretches of each way that reach this tile, by layer. */
  runs: SurfaceWay[];
  /** The areas whose outline, closed, can reach into it. */
  areas: SurfaceArea[];
  /** The carriageway before it was cut to the box: what the sidewalk is cut round, so a
   * kerb just over the tile's edge still stops it. Empty on a tile planned at deploy, which
   * comes with everything made from it (surfaceBake.ts). */
  closedCarriageway: ClipPaths;
  /** Planned the first time it is asked for (planTileSidewalk). */
  sidewalk: Polygon[] | null;
  /** The sidewalk planned at deploy, until it is asked for (surfaceBake.ts). */
  bakedSidewalk?: (() => Polygon[]) | null;
  /** Found the first time they are asked for (tileKerbDrops). */
  drops: KerbDrop[] | null;
}

export interface RoadSurfacePlan {
  tiles: readonly SurfaceTile[];
  /** The tile over a point, if anything was planned there. */
  tileAt(x: number, z: number): SurfaceTile | null;
}

interface PlanInternals extends RoadSurfacePlan {
  tiles: readonly PlannedTile[];
}

/** How far a simplified way may leave the line it was drawn on. Round a curve the map
 * puts a vertex every metre or two; at four centimetres a 20m radius keeps one every 2.5m. */
const SIMPLIFY_TOLERANCE = 0.04;

/** A piece of sidewalk smaller than this that a cut left is a scrap of a round end, not a
 * pavement: the scraps between two ramps' cuts measured 10-25m². */
const MIN_SIDEWALK_PIECE = 30;

/**
 * `points` without the ones that lie within SIMPLIFY_TOLERANCE of the line between their
 * neighbours that are kept. Done once a way, before it is cut into tiles' runs, so every
 * tile widens the same line and two of them agree on its kerbs at their seam.
 */
function simplified(points: readonly LocalPoint[]): readonly LocalPoint[] {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const spans = [0, points.length - 1];
  while (spans.length) {
    const to = spans.pop()!;
    const from = spans.pop()!;
    const a = points[from];
    const b = points[to];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    let worst = -1;
    let worstBy = SIMPLIFY_TOLERANCE * SIMPLIFY_TOLERANCE;
    for (let index = from + 1; index < to; index += 1) {
      const px = points[index].x - a.x;
      const pz = points[index].z - a.z;
      // A way closed on itself has its two ends at one point: distance to that point.
      const t = lengthSq > 1e-12 ? Math.max(0, Math.min(1, (px * dx + pz * dz) / lengthSq)) : 0;
      const by = (px - dx * t) ** 2 + (pz - dz * t) ** 2;
      if (by > worstBy) { worstBy = by; worst = index; }
    }
    if (worst < 0) continue;
    keep[worst] = 1;
    spans.push(from, worst, worst, to);
  }
  const kept: LocalPoint[] = [];
  for (let index = 0; index < points.length; index += 1) if (keep[index]) kept.push(points[index]);
  return kept;
}

/** How far outside a tile a stretch of way can still change what is inside it: its own
 * half-width and pavement, and the closing either side of both. */
function reachOf(way: SurfaceWay): number {
  const isDriven = way.layer === 'carriageway' || way.layer === 'cobble';
  return way.halfWidth + way.pavement + 2 * CLOSE_RADIUS + 1 + (isDriven ? ISLAND.extent : 0);
}

/**
 * The stretches of each way that reach each tile. A way through a tile's corner is cut to
 * the segments whose own box, grown by the way's reach, meets the tile: the cut ends then
 * lie a reach outside it, and the round end the clipper gives each of them cannot change
 * anything inside.
 */
function* runsByTileJob(ways: readonly SurfaceWay[]): Generator<void, Map<string, { ix: number; iz: number; runs: SurfaceWay[] }>, void> {
  const tiles = new Map<string, { ix: number; iz: number; runs: SurfaceWay[]; open: Map<number, { last: number; points: LocalPoint[] }> }>();
  for (let wayIndex = 0; wayIndex < ways.length; wayIndex += 1) {
    if (wayIndex % WAYS_PER_YIELD === WAYS_PER_YIELD - 1) yield;
    const way = ways[wayIndex];
    if (way.points.length < 2 || !(way.halfWidth > 0)) continue;
    const reach = reachOf(way);
    if (way.endHalfWidth !== undefined) {
      // Whole in every tile it can reach: cut, each piece would have to work out its width.
      const xs = way.points.map((point) => point.x);
      const zs = way.points.map((point) => point.z);
      for (let iz = Math.floor((Math.min(...zs) - reach) / SURFACE_TILE); iz <= Math.floor((Math.max(...zs) + reach) / SURFACE_TILE); iz += 1) {
        for (let ix = Math.floor((Math.min(...xs) - reach) / SURFACE_TILE); ix <= Math.floor((Math.max(...xs) + reach) / SURFACE_TILE); ix += 1) {
          const key = `${ix},${iz}`;
          const tile = tiles.get(key);
          if (tile) tile.runs.push(way);
          else tiles.set(key, { ix, iz, runs: [way], open: new Map() });
        }
      }
      continue;
    }
    const points = simplified(way.points);
    for (let segment = 0; segment < points.length - 1; segment += 1) {
      const a = points[segment];
      const b = points[segment + 1];
      const minIx = Math.floor((Math.min(a.x, b.x) - reach) / SURFACE_TILE);
      const maxIx = Math.floor((Math.max(a.x, b.x) + reach) / SURFACE_TILE);
      const minIz = Math.floor((Math.min(a.z, b.z) - reach) / SURFACE_TILE);
      const maxIz = Math.floor((Math.max(a.z, b.z) + reach) / SURFACE_TILE);
      for (let iz = minIz; iz <= maxIz; iz += 1) {
        for (let ix = minIx; ix <= maxIx; ix += 1) {
          const key = `${ix},${iz}`;
          let tile = tiles.get(key);
          if (!tile) {
            tile = { ix, iz, runs: [], open: new Map() };
            tiles.set(key, tile);
          }
          const run = tile.open.get(wayIndex);
          if (run && run.last === segment - 1) {
            run.points.push(b);
            run.last = segment;
          } else {
            const points = [a, b];
            tile.open.set(wayIndex, { last: segment, points });
            tile.runs.push({ points, halfWidth: way.halfWidth, layer: way.layer, pavement: way.pavement });
          }
        }
      }
    }
  }
  return tiles;
}

/** Ways cut into tiles' runs between two yields, and tiles signed: a snapshot's few
 * thousand ways and few hundred tiles were one 15-25ms slice, the plan's begin being the
 * one part of it that ran unsliced. */
const WAYS_PER_YIELD = 256;
const TILES_PER_YIELD = 48;

/** The outline of a stretch `from` half-widths wide at its start and `to` at its end, square
 * at both, wound as the clipper grows an outline. */
function taperRing(points: readonly LocalPoint[], from: number, to: number): LocalPoint[] {
  const along = [0];
  for (let index = 1; index < points.length; index += 1) {
    along.push(along[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  const left: LocalPoint[] = [];
  const right: LocalPoint[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const a = points[Math.max(0, index - 1)];
    const b = points[Math.min(points.length - 1, index + 1)];
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const half = from + (to - from) * (along[index] / (along[along.length - 1] || 1));
    const nx = (-(b.z - a.z) / length) * half;
    const nz = ((b.x - a.x) / length) * half;
    left.push({ x: points[index].x + nx, z: points[index].z + nz });
    right.push({ x: points[index].x - nx, z: points[index].z - nz });
  }
  return [...right, ...left.reverse()];
}

/** `runs` widened by `extra` beyond their own width and joined: one offset per width, as
 * the clipper takes one distance a call. */
function widened(runs: readonly SurfaceWay[], widthOf: (run: SurfaceWay) => number): ClipPaths {
  const byWidth = new Map<number, Array<readonly LocalPoint[]>>();
  const strips: Array<ClipPaths[number]> = [];
  for (const run of runs) {
    if (run.endHalfWidth !== undefined) {
      strips.push(...offsetPaths(ringsToPaths([taperRing(run.points, run.halfWidth, run.endHalfWidth)]), widthOf(run) - run.halfWidth));
      continue;
    }
    const width = Math.round(widthOf(run) * 100) / 100;
    const lines = byWidth.get(width);
    if (lines) lines.push(run.points);
    else byWidth.set(width, [run.points]);
  }
  const tapered = strips.length > 0;
  for (const [width, lines] of byWidth) strips.push(...bufferPolylines(lines, width));
  return byWidth.size > 1 || tapered ? unionPaths(strips) : strips;
}

/** `runs` joined into one outline and closed by `radius`, a slice for the joining and one
 * for the closing: the two together took up to 20ms for a dense tile. `areas` are joined
 * in with them, grown by the radius as the runs are, so the closing rounds where the two
 * meet. */
function* closedSurfaceJob(
  runs: readonly SurfaceWay[],
  radius: number,
  widthOf: (run: SurfaceWay) => number,
  areas: readonly SurfaceArea[] = [],
): Generator<void, ClipPaths, void> {
  if (runs.length === 0 && areas.length === 0) return [];
  let joined = runs.length ? widened(runs, (run) => widthOf(run) + radius) : [];
  if (areas.length) {
    const grown = offsetPaths(areas.flatMap((area) => polygonPaths(area.outer, area.holes)), radius);
    yield;
    joined = joined.length ? unionPaths([...joined, ...grown]) : grown;
  }
  yield;
  return offsetPaths(joined, -radius);
}

const ofLayer = (runs: readonly SurfaceWay[], layer: SurfaceLayer) => runs.filter((run) => run.layer === layer);

/** Each area under the tiles its box, grown by the closing, meets. */
function areasByTile(areas: readonly SurfaceArea[]): Map<string, { ix: number; iz: number; areas: SurfaceArea[] }> {
  const tiles = new Map<string, { ix: number; iz: number; areas: SurfaceArea[] }>();
  const reach = 2 * CLOSE_RADIUS + 1;
  for (const area of areas) {
    if (area.outer.length < 3) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const point of area.outer) {
      if (point.x < minX) minX = point.x;
      if (point.x > maxX) maxX = point.x;
      if (point.z < minZ) minZ = point.z;
      if (point.z > maxZ) maxZ = point.z;
    }
    for (let iz = Math.floor((minZ - reach) / SURFACE_TILE); iz <= Math.floor((maxZ + reach) / SURFACE_TILE); iz += 1) {
      for (let ix = Math.floor((minX - reach) / SURFACE_TILE); ix <= Math.floor((maxX + reach) / SURFACE_TILE); ix += 1) {
        const key = `${ix},${iz}`;
        const tile = tiles.get(key);
        if (tile) tile.areas.push(area);
        else tiles.set(key, { ix, iz, areas: [area] });
      }
    }
  }
  return tiles;
}

/** Whether a run's paving can reach into the box: its own sidewalk or footway, closed.
 * Narrower than what makes it one of the tile's runs, which is everything that could
 * change the tile's outlines; a tile with nothing but that context in it is no tile. */
function pavesInto(run: SurfaceWay, box: Box): boolean {
  if (run.layer !== 'paved' && !((run.layer === 'carriageway' || run.layer === 'cobble') && run.pavement > 0)) return false;
  const reach = run.halfWidth + run.pavement + CLOSE_RADIUS;
  for (let index = 0; index < run.points.length - 1; index += 1) {
    const a = run.points[index];
    const b = run.points[index + 1];
    if (Math.max(a.x, b.x) + reach >= box.minX && Math.min(a.x, b.x) - reach <= box.maxX
      && Math.max(a.z, b.z) + reach >= box.minZ && Math.min(a.z, b.z) - reach <= box.maxZ) return true;
  }
  return false;
}

/** What a tile's runs are clipped to, which is all the clipping of a tile: the outlines it
 * draws and the closed carriageway its sidewalk is cut round. Everything else on the tile
 * is the main thread's own. */
export interface TileShapes {
  carriageway: Polygon[];
  cobble: Polygon[];
  gravel: Polygon[];
  closedCarriageway: ClipPaths;
}

/**
 * A tile's shapes from the stretches of way that reach it, in slices. A function of the
 * runs and the box alone, so a worker can do it (surfacePlan.worker.ts) and hand back what
 * the main thread would have made.
 */
function* tileShapesJob(runs: readonly SurfaceWay[], box: Box): Generator<void, TileShapes, void> {
  const cobbleRuns = ofLayer(runs, 'cobble');
  const drivenRuns = cobbleRuns.length
    ? runs.filter((run) => run.layer === 'carriageway' || run.layer === 'cobble')
    : ofLayer(runs, 'carriageway');
  const closed = yield* closedSurfaceJob(drivenRuns, CLOSE_RADIUS, (run) => run.halfWidth);
  yield;
  let closedCarriageway = fillSmallHoles(cleanPaths(closed), ISLAND);
  const mouths = ofLayer(runs, 'mouth');
  if (mouths.length && closedCarriageway.length) {
    closedCarriageway = differencePaths(closedCarriageway, mouths.flatMap((run) => bufferPolylines([run.points], run.halfWidth, 'butt')));
    yield;
  }
  // After the closing, which would fill a wedge this thin along a kerb straight back in.
  const narrows = ofLayer(runs, 'narrow');
  if (narrows.length && closedCarriageway.length) {
    closedCarriageway = differencePaths(closedCarriageway, widened(narrows, (run) => run.halfWidth));
    yield;
  }
  const carriageway = toPolygons(closedCarriageway, box);
  yield;
  const cobble = cobbleRuns.length
    ? toPolygons(yield* closedSurfaceJob(cobbleRuns, PATH_CLOSE_RADIUS, (run) => run.halfWidth), box)
    : [];
  if (cobbleRuns.length) yield;
  const gravel = toPolygons(yield* closedSurfaceJob(ofLayer(runs, 'gravel'), PATH_CLOSE_RADIUS, (run) => run.halfWidth), box);
  return { carriageway, cobble, gravel, closedCarriageway };
}

/** `tileShapesJob` run whole. */
export function tileShapes(runs: readonly SurfaceWay[], box: Box): TileShapes {
  const job = tileShapesJob(runs, box);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Tiles' shapes worked out somewhere else than in the build's own slices: a pool of workers
 * (surfacePlanClient.ts). */
export interface SurfaceTileOffload {
  /** Starts the tiles, or null when there is nowhere to send them. */
  plan(tiles: ReadonlyArray<{ box: Box; runs: readonly SurfaceWay[] }>): SurfaceTileRequest | null;
  /** Whether the build cannot wait a frame for them: one run straight through, whose loop
   * would never let a worker's answer in. */
  mustFinishNow(): boolean;
  /** Called before each yield spent waiting, to give the rest of the frame back. */
  wait(): void;
}

export interface SurfaceTileRequest {
  /** Every tile answered or given up on. */
  settled(): boolean;
  /** The shapes of the tile asked for at `index`, unpacked now and handed over once;
   * undefined for one not answered (yet, or ever: a worker that failed). */
  take(index: number): TileShapes | undefined;
  /** Drops whatever has not been answered. */
  cancel(): void;
}

/** Fewer tiles than this to plan are planned here: a tile or two at the edge of a streamed
 * snapshot costs less than the round trip. */
const OFFLOAD_MIN_TILES = 4;

export interface RoadSurfaceOptions {
  focus?: { x: number; z: number; radius: number };
  cache?: SurfaceTileCache;
  /** Squares laid with the sidewalk (SurfaceArea). */
  areas?: readonly SurfaceArea[];
  /** Tiles planned at deploy, taken for the ones the cache does not have (surfaceBake.ts).
   * Matched by the cache's signature, so it needs a cache. */
  bake?: SurfaceBake | null;
  /** Where to plan the tiles the cache does not have; here, in slices, without one. */
  offload?: SurfaceTileOffload | null;
}

/** A plan begun: the tiles the cache does not have already sent to the workers, if there
 * are any, and nothing laid out yet. */
export interface RoadSurfacePlanning {
  /** The plan, in slices: waits a frame at a time for whatever the workers have not
   * answered, and plans here what they cannot. Run once. */
  finish(): Generator<void, RoadSurfacePlan, void>;
  /** Drops what the workers have not planned, for a build given up before it finishes. */
  cancel(): void;
}

/**
 * The carriageway and the paths of every tile any way or area reaches, a tile a slice.
 * With a `focus`, only the tiles within its radius.
 */
export function* planRoadSurfaceJob(
  ways: readonly SurfaceWay[],
  options: RoadSurfaceOptions = {},
): Generator<void, RoadSurfacePlan, void> {
  return yield* beginRoadSurfacePlan(ways, options).finish();
}

/** A tile to lay out, with what the cache has kept of it. */
interface PlanEntry {
  key: string;
  box: Box;
  runs: SurfaceWay[];
  areas: SurfaceArea[];
  signature: number;
  kept: PlannedTile | null;
  /** Planned at deploy from these same runs and areas. */
  baked: BakedTileShapes | null;
}

/**
 * `planRoadSurfaceJob` in two halves, so a build can do other work while the workers plan:
 * begun as soon as the ways are known, finished where the plan is first needed. Begun is
 * cheap and unsliced (which tiles, and what the cache has of them); all the clipping is in
 * the workers or in `finish`.
 */
export function beginRoadSurfacePlan(ways: readonly SurfaceWay[], options: RoadSurfaceOptions = {}): RoadSurfacePlanning {
  const job = beginRoadSurfacePlanJob(ways, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `beginRoadSurfacePlan` in slices: the workers are sent their tiles at its end. */
export function* beginRoadSurfacePlanJob(
  ways: readonly SurfaceWay[],
  options: RoadSurfaceOptions = {},
): Generator<void, RoadSurfacePlanning, void> {
  const { focus, cache, bake, offload } = options;
  const byTile = new Map<string, { ix: number; iz: number; runs: SurfaceWay[]; areas: SurfaceArea[] }>();
  for (const [key, { ix, iz, runs }] of yield* runsByTileJob(ways)) byTile.set(key, { ix, iz, runs, areas: [] });
  for (const [key, { ix, iz, areas }] of areasByTile(options.areas ?? [])) {
    const tile = byTile.get(key);
    if (tile) tile.areas = areas;
    else byTile.set(key, { ix, iz, runs: [], areas });
  }
  // Every tile first, with what the cache has kept of it, so the ones it has not can be
  // sent off together; then laid out in this order, as one pass over them would have.
  const entries: PlanEntry[] = [];
  let signed = 0;
  for (const [key, { ix, iz, runs, areas }] of byTile) {
    if (signed++ % TILES_PER_YIELD === TILES_PER_YIELD - 1) yield;
    const box: Box = {
      minX: ix * SURFACE_TILE, minZ: iz * SURFACE_TILE, maxX: (ix + 1) * SURFACE_TILE, maxZ: (iz + 1) * SURFACE_TILE,
    };
    if (focus) {
      const dx = Math.max(box.minX - focus.x, 0, focus.x - box.maxX);
      const dz = Math.max(box.minZ - focus.z, 0, focus.z - box.maxZ);
      if (dx * dx + dz * dz > focus.radius * focus.radius) continue;
    }
    const signature = cache ? signatureOf(runs, areas) : 0;
    const cached = cache?.tiles.get(key);
    const kept = cached && cached.signature === signature ? cached.tile as PlannedTile : null;
    entries.push({ key, box, runs, areas, signature, kept, baked: cache && !kept ? bake?.tile(key, signature) ?? null : null });
  }
  const missing: number[] = [];
  for (let at = 0; at < entries.length; at += 1) if (!entries[at].kept && !entries[at].baked) missing.push(at);
  // Not sent at all to be run straight through: the workers would plan what this thread
  // is planning, and take cores from it doing so.
  const request = offload && missing.length >= OFFLOAD_MIN_TILES && !offload.mustFinishNow()
    ? offload.plan(missing.map((at) => ({ box: entries[at].box, runs: entries[at].runs })))
    : null;
  return {
    finish: () => finishRoadSurfacePlanJob(entries, missing, request, offload ?? null, cache ?? null),
    cancel: () => request?.cancel(),
  };
}

function* finishRoadSurfacePlanJob(
  entries: readonly PlanEntry[],
  missing: readonly number[],
  request: SurfaceTileRequest | null,
  offload: SurfaceTileOffload | null,
  cache: SurfaceTileCache | null,
): Generator<void, RoadSurfacePlan, void> {
  const byKey = new Map<string, PlannedTile>();
  const tiles: PlannedTile[] = [];
  const shapes = new Array<TileShapes | undefined>(entries.length);
  if (request) {
    // Unpacking a tile is a fraction of planning one, but a few dozen of them are a frame:
    // a slice each, taken as they come in rather than all once the last has.
    const unpack = function* () {
      for (let index = 0; index < missing.length; index += 1) {
        if (shapes[missing[index]]) continue;
        const answered = request.take(index);
        if (!answered) continue;
        shapes[missing[index]] = answered;
        yield;
      }
    };
    try {
      // Waited for a frame at a time; a build that has to finish now plans the rest here.
      while (!request.settled() && !offload!.mustFinishNow()) {
        yield* unpack();
        offload!.wait();
        yield;
      }
      yield* unpack();
    } finally {
      request.cancel();
    }
  }
  for (const at of missing) {
    if (shapes[at]) continue;
    shapes[at] = yield* tileShapesJob(entries[at].runs, entries[at].box);
    yield;
  }
  for (let at = 0; at < entries.length; at += 1) {
    const { key, box, runs, areas, signature, kept, baked } = entries[at];
    let tile: PlannedTile;
    if (kept) {
      tile = kept;
      // Back of the queue: the oldest entries are the first a Map hands out.
      cache!.tiles.delete(key);
    } else {
      tile = baked
        ? { box, ...baked.shapes, closedCarriageway: [], runs, areas, sidewalk: null, bakedSidewalk: baked.sidewalk, drops: baked.drops }
        : { box, ...shapes[at]!, runs, areas, sidewalk: null, drops: null };
    }
    cache?.tiles.set(key, { signature, tile });
    if (tile.carriageway.length || tile.cobble.length || tile.gravel.length || areas.length || runs.some((run) => pavesInto(run, box))) {
      byKey.set(key, tile);
      tiles.push(tile);
    }
  }
  if (cache) {
    for (const key of cache.tiles.keys()) {
      if (cache.tiles.size <= CACHE_LIMIT) break;
      cache.tiles.delete(key);
    }
  }
  const plan: PlanInternals = {
    tiles,
    tileAt: (x, z) => byKey.get(`${Math.floor(x / SURFACE_TILE)},${Math.floor(z / SURFACE_TILE)}`) ?? null,
  };
  return plan;
}

export function planRoadSurface(
  ways: readonly SurfaceWay[],
  options: RoadSurfaceOptions = {},
): RoadSurfacePlan {
  const job = planRoadSurfaceJob(ways, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * A tile's sidewalk: the carriageways that take one, grown by their pavement's width, and
 * the paved footways, joined and closed like the carriageway, with the carriageway cut out
 * of them. Round every corner and every island because the carriageway is.
 *
 * Planned when first asked for and kept on the tile: the street layer wants the tiles
 * near the player, again and again as they move, and the far ones never.
 */
export function planTileSidewalk(tile: SurfaceTile): Polygon[] {
  const job = planTileSidewalkJob(tile);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** The tile's sidewalk if it is planned already, here or at deploy. */
function plannedSidewalk(planned: PlannedTile): Polygon[] | null {
  if (!planned.sidewalk && planned.bakedSidewalk) planned.sidewalk = planned.bakedSidewalk();
  planned.bakedSidewalk = null;
  return planned.sidewalk;
}

/** `planTileSidewalk` in slices: the band's joining, its closing, and the carriageway cut
 * out of it. */
export function* planTileSidewalkJob(tile: SurfaceTile): Generator<void, Polygon[], void> {
  const planned = tile as PlannedTile;
  const ready = plannedSidewalk(planned);
  if (ready) return ready;
  const laid = yield* tileSidewalkJob(planned.runs, planned.areas, planned.closedCarriageway, tile.box);
  // Planned meanwhile by another job (the street layer, the sidewalks laid ahead of it, or a
  // worker's answer): the first is kept, so the piece laid from it is the tile's one piece.
  planned.sidewalk ??= laid;
  return planned.sidewalk;
}

/** Every tile the cache holds, planned to the end: what a bake is made of
 * (surfaceBake.ts), at deploy. */
export function* cachedTileShapes(cache: SurfaceTileCache): Generator<{ key: string; signature: number; shapes: PlannedShapes; sidewalk: Polygon[]; drops: KerbDrop[] }> {
  for (const [key, { signature, tile }] of cache.tiles) {
    yield { key, signature, shapes: tile as PlannedTile, sidewalk: planTileSidewalk(tile), drops: tileKerbDrops(tile) };
  }
}

/** What a tile's sidewalk is planned from, for a worker to plan it (surfacePlanProtocol.ts);
 * null for a tile whose sidewalk is already planned. */
export function tileSidewalkInputs(tile: SurfaceTile): SidewalkInputs | null {
  const planned = tile as PlannedTile;
  if (plannedSidewalk(planned)) return null;
  return { box: tile.box, runs: planned.runs, areas: planned.areas, closedCarriageway: planned.closedCarriageway };
}

/** Keeps a sidewalk planned elsewhere as the tile's, unless one was planned first. */
export function adoptTileSidewalk(tile: SurfaceTile, sidewalk: Polygon[]): void {
  const planned = tile as PlannedTile;
  planned.sidewalk ??= sidewalk;
}

export interface SidewalkInputs {
  box: Box;
  runs: readonly SurfaceWay[];
  areas: readonly SurfaceArea[];
  closedCarriageway: ClipPaths;
}

/** A tile's sidewalk from its inputs alone, so a worker can plan it. */
export function* tileSidewalkJob(
  runs: readonly SurfaceWay[],
  areas: readonly SurfaceArea[],
  closedCarriageway: ClipPaths,
  box: Box,
): Generator<void, Polygon[], void> {
  const paving = runs.filter((run) => run.layer === 'paved' || ((run.layer === 'carriageway' || run.layer === 'cobble') && run.pavement > 0));
  const band = yield* closedSurfaceJob(
    paving,
    CLOSE_RADIUS,
    (run) => run.halfWidth + (run.layer === 'carriageway' || run.layer === 'cobble' ? run.pavement : 0),
    areas,
  );
  yield;
  // Round the end of a street's surface, the sidewalk goes on round: a dead end's. Where
  // the street carries on up a ramp or over a bridge, that ring lay across the road, a
  // kerb and a disc of paving at the foot of every ramp; cut there, it ends square.
  const cuts: ClipPaths[number][] = [];
  for (const run of runs) {
    if (run.layer === 'cut' || run.layer === 'ramp' || run.layer === 'mouth') cuts.push(...bufferPolylines([run.points], run.halfWidth, 'butt'));
  }
  const clear = cuts.length ? [...closedCarriageway, ...cuts] : closedCarriageway;
  const laid = differencePaths(band, clear);
  if (cuts.length === 0) return toPolygons(laid, box);
  yield;
  // Where a street ends in two ramps going different ways, what is left of its sidewalk's
  // round end between their two cuts is a wedge of paving on its own beside the road.
  // Told apart by size and by a cut being what made its edge, and whole, before the tile's
  // edge cuts anything.
  const onCut = outlineProbe(toPolygons(unionPaths(cuts)), 0.05);
  const pieces = toPolygons(laid).filter((polygon) => polygonArea(polygon) >= MIN_SIDEWALK_PIECE
    || !polygon.outer.some((point) => onCut(point.x, point.z)));
  return toPolygons(ringsToPaths(pieces.flatMap((polygon) => [polygon.outer, ...polygon.holes])), box);
}

/**
 * Where the tile's paths and zebra crossings meet its kerb: each one's crossing of the
 * carriageway's closed outline, the line its sidewalk is kerbed on (kerbDrops.ts). The
 * outline before the tile's box cut it, so a seam is no kerb. Kept on the tile.
 */
export function tileKerbDrops(tile: SurfaceTile): KerbDrop[] {
  const planned = tile as PlannedTile;
  if (planned.drops) return planned.drops;
  // A strip whose width falls along it is a street's own pavement (pavementTapers.ts).
  const paths = planned.runs.filter((run) => run.endHalfWidth === undefined
    && (run.layer === 'paved' || run.layer === 'gravel' || run.layer === 'walk'));
  planned.drops = paths.length ? kerbDropsFor(paths, pathsToRings(planned.closedCarriageway)) : [];
  return planned.drops;
}

/** The outlines of the ramps a tile's streets climb out on, which its paving stands beside
 * (sidewalks.ts). */
export function tileRamps(tile: SurfaceTile): Polygon[] {
  const ramps = (tile as PlannedTile).runs.filter((run) => run.layer === 'ramp');
  return ramps.length ? toPolygons(unionPaths(ramps.flatMap((run) => bufferPolylines([run.points], run.halfWidth, 'butt')))) : [];
}

/** Whether (x, z) is inside the ring, by crossing count. */
function inRing(ring: readonly LocalPoint[], x: number, z: number): boolean {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index];
    const b = ring[previous];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) inside = !inside;
  }
  return inside;
}

/** Whether (x, z) is on any of the polygons: inside an outline and in none of its holes. */
export function pointInPolygons(polygons: readonly Polygon[], x: number, z: number): boolean {
  for (const polygon of polygons) {
    if (!inRing(polygon.outer, x, z)) continue;
    if (!polygon.holes.some((hole) => inRing(hole, x, z))) return true;
  }
  return false;
}

/** Whether (x, z) is on the planned carriageway. */
export function onCarriageway(plan: RoadSurfacePlan, x: number, z: number): boolean {
  const tile = plan.tileAt(x, z);
  return !!tile && pointInPolygons(tile.carriageway, x, z);
}
