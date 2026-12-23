/**
 * The runs of track a train goes along: the world's built rail lines (ThreeWorld.getRailways)
 * joined end to end, each in the one direction its trains run.
 *
 * The world cuts every line where a map tile ends, so a train needs the pieces joined back
 * into one line. Where more than two ways meet (a switch), a run carries on along the
 * straightest, and the others are runs of their own, so each way is in exactly one run.
 *
 * Each run carries one direction, so two trains never run through each other on it. A
 * double track is two runs, and which way each runs follows the rule of the road: Swedish
 * railways keep left, and the tunnelbana and the trams keep right. A single track runs one
 * way, fixed by its id.
 *
 * Pure: no THREE, no world state, so it is tested on its own.
 */
import { createSpatialGrid } from '@/world/spatialGrid';
import type { LocalPoint, RoadStructure, WorldRailway } from '@/world/types';

/** The kinds a train runs on. A funicular is a cable car, and a preserved line runs a
 * museum train on a summer Sunday. */
const RUNNING_KINDS = new Set(['rail', 'light_rail', 'subway', 'tram', 'narrow_gauge']);
/** The kinds that keep right: the tunnelbana, and the trams with the traffic they run in. */
const KEEPS_RIGHT = new Set(['subway', 'tram']);
/** Ends of two ways this close meet: a tile edge leaves a few centimetres between them. */
const JOIN_METERS = 1;
/** A run carries on through a meeting only this straight: past it the ways only touch. */
const MIN_CARRY_ON_COS = Math.cos((35 * Math.PI) / 180);
/** A parallel track this far beside a run, of the same kind, is its other direction. */
const TRACK_BESIDE_MIN = 2.5;
const TRACK_BESIDE_MAX = 8;
/** Points a run looks beside itself from, spread along it: a dozen settle which side the
 * other track is on, and every 25 m of every run in a central build was most of the cost of
 * building the runs. */
const BESIDE_SAMPLES = 12;

/** One way of a run, in run order. */
export interface TrainRunPiece {
  railId: string;
  structure: RoadStructure | undefined;
  /** Whether the run goes along this way against the way's own point order. */
  reversed: boolean;
  /** Where along the run this way starts, and its length. */
  start: number;
  length: number;
}

export interface TrainRun {
  /** The smallest rail id in it: the same run, however its ways were listed. */
  id: string;
  kind: string;
  /** In the direction its trains run. */
  points: LocalPoint[];
  /** How far along the run each point is. */
  distances: number[];
  length: number;
  pieces: TrainRunPiece[];
  /**
   * The run's point nearest the world origin, and the way it is on: what its direction (on
   * a single track) and its trains' timetable are keyed to. A rebuild round a player who
   * has moved on adds and drops ways at a run's far ends, and keyed to its first way or
   * its smallest id, every train on it jumped or turned round.
   */
  anchor: { railId: string; along: number };
}

interface Way {
  rail: WorldRailway;
  length: number;
}

interface WayEnd {
  /** Its own place in the list: way * 2 + end. */
  index: number;
  way: number;
  /** 0: the way's first point; 1: its last. */
  end: 0 | 1;
  point: LocalPoint;
  /** Unit vector out of the way at this end. */
  out: LocalPoint;
}

function lengthOf(points: readonly LocalPoint[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z);
  return total;
}

function unit(from: LocalPoint, to: LocalPoint): LocalPoint {
  const length = Math.hypot(to.x - from.x, to.z - from.z) || 1;
  return { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
}

/** A stable small number from a string (FNV-1a). */
export function hashOf(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** The runs on `rails`, all at once: for tests and small sets. The runtime advances
 * buildTrainRunsJob a slice a frame. */
export function buildTrainRuns(rails: readonly WorldRailway[]): TrainRun[] {
  const job = buildTrainRunsJob(rails);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** Ends paired, runs assembled, or runs turned between two yields: a central build's few
 * hundred lines took 4 to 11 ms whole, a frame's worth on top of the frame. */
const ENDS_PER_SLICE = 300;
const CHAINS_PER_SLICE = 40;
const RUNS_PER_SLICE = 6;

/** Maximum length of a `service`-tagged switch/crossover link promoted to bridge two
 * running tracks of the same kind so a train line is not cut in half across a junction. */
const MAX_SERVICE_BRIDGE_METERS = 80;

export function* buildTrainRunsJob(rails: readonly WorldRailway[]): Generator<void, TrainRun[], void> {
  // In id order, so the same lines make the same runs however they were listed.
  const mainWays: Way[] = rails
    .filter((rail) => RUNNING_KINDS.has(rail.kind) && !rail.service && rail.points.length >= 2)
    .map((rail) => ({ rail, length: lengthOf(rail.points) }))
    .filter((way) => way.length > 0);
  if (!mainWays.length) return [];

  // Short service-tagged connectors (crossovers, station throats) whose both endpoints meet
  // running tracks of the same kind cleanly bridge gaps without turning yards/sidings into runs.
  const serviceCandidates = rails
    .filter((rail) => RUNNING_KINDS.has(rail.kind) && !!rail.service && rail.points.length >= 2)
    .map((rail) => ({ rail, length: lengthOf(rail.points) }))
    .filter((way) => way.length > 0 && way.length < MAX_SERVICE_BRIDGE_METERS);
  const ways: Way[] = [...mainWays];
  if (serviceCandidates.length) {
    const mainEnds: Array<{ kind: string; point: LocalPoint; out: LocalPoint }> = [];
    for (const way of mainWays) {
      const pts = way.rail.points;
      mainEnds.push({ kind: way.rail.kind, point: pts[0], out: unit(pts[1], pts[0]) });
      mainEnds.push({ kind: way.rail.kind, point: pts[pts.length - 1], out: unit(pts[pts.length - 2], pts[pts.length - 1]) });
    }
    const mainGrid = createSpatialGrid(mainEnds, (end) => ({
      minX: end.point.x - JOIN_METERS,
      maxX: end.point.x + JOIN_METERS,
      minZ: end.point.z - JOIN_METERS,
      maxZ: end.point.z + JOIN_METERS,
    }), { cellMeters: 4 });
    const connectsMain = (kind: string, point: LocalPoint, out: LocalPoint): boolean => {
      const box = { minX: point.x, maxX: point.x, minZ: point.z, maxZ: point.z };
      return mainGrid.anyNear(box, (other) => (
        other.kind === kind
        && Math.hypot(other.point.x - point.x, other.point.z - point.z) <= JOIN_METERS
        && -(out.x * other.out.x + out.z * other.out.z) >= MIN_CARRY_ON_COS
      ));
    };
    for (const candidate of serviceCandidates) {
      const pts = candidate.rail.points;
      const startOut = unit(pts[1], pts[0]);
      const endOut = unit(pts[pts.length - 2], pts[pts.length - 1]);
      if (
        connectsMain(candidate.rail.kind, pts[0], startOut)
        && connectsMain(candidate.rail.kind, pts[pts.length - 1], endOut)
      ) {
        ways.push(candidate);
      }
    }
  }
  ways.sort((a, b) => (a.rail.id < b.rail.id ? -1 : a.rail.id > b.rail.id ? 1 : 0));

  const ends: WayEnd[] = [];
  ways.forEach((way, index) => {
    const points = way.rail.points;
    ends.push({ index: index * 2, way: index, end: 0, point: points[0], out: unit(points[1], points[0]) });
    ends.push({ index: index * 2 + 1, way: index, end: 1, point: points[points.length - 1], out: unit(points[points.length - 2], points[points.length - 1]) });
  });
  const grid = createSpatialGrid(ends, (end) => ({
    minX: end.point.x - JOIN_METERS, maxX: end.point.x + JOIN_METERS, minZ: end.point.z - JOIN_METERS, maxZ: end.point.z + JOIN_METERS,
  }), { cellMeters: 4 });

  // Pair the ends meeting at each place, straightest first, so a switch pairs its main line
  // whichever way was looked at first.
  const candidates: Array<{ a: number; b: number; straightness: number }> = [];
  for (let index = 0; index < ends.length; index += 1) {
    if (index > 0 && index % ENDS_PER_SLICE === 0) yield;
    const end = ends[index];
    const box = { minX: end.point.x, maxX: end.point.x, minZ: end.point.z, maxZ: end.point.z };
    grid.forEachNear(box, (other) => {
      const otherIndex = other.index;
      if (otherIndex <= index || other.way === end.way) return;
      if (ways[other.way].rail.kind !== ways[end.way].rail.kind) return;
      if (Math.hypot(other.point.x - end.point.x, other.point.z - end.point.z) > JOIN_METERS) return;
      // Out of one way and into the other: the second's out turned round.
      const straightness = -(end.out.x * other.out.x + end.out.z * other.out.z);
      if (straightness >= MIN_CARRY_ON_COS) candidates.push({ a: index, b: otherIndex, straightness });
    });
  }
  yield;
  candidates.sort((first, second) => second.straightness - first.straightness || first.a - second.a || first.b - second.b);
  const partner = new Map<number, number>();
  for (const { a, b } of candidates) {
    if (partner.has(a) || partner.has(b)) continue;
    partner.set(a, b);
    partner.set(b, a);
  }

  // Walk each run from an unpaired end; what is left after that is loops.
  const used = new Set<number>();
  const chains: Array<Array<{ way: number; reversed: boolean }>> = [];
  const walk = (startEnd: number) => {
    const chain: Array<{ way: number; reversed: boolean }> = [];
    let at = startEnd;
    while (!used.has(ends[at].way)) {
      const { way, end } = ends[at];
      used.add(way);
      // Entering at the way's last point, the run goes along it backwards.
      chain.push({ way, reversed: end === 1 });
      const leaving = way * 2 + (end === 0 ? 1 : 0);
      const next = partner.get(leaving);
      if (next === undefined) break;
      at = next;
    }
    if (chain.length) chains.push(chain);
  };
  for (let index = 0; index < ends.length; index += 1) {
    if (!partner.has(index) && !used.has(ends[index].way)) walk(index);
  }
  for (let index = 0; index < ends.length; index += 2) {
    if (!used.has(ends[index].way)) walk(index);
  }

  yield;
  const runs: TrainRun[] = [];
  for (let index = 0; index < chains.length; index += 1) {
    if (index > 0 && index % CHAINS_PER_SLICE === 0) yield;
    runs.push(assemble(chains[index].map(({ way, reversed }) => ({ way: ways[way], reversed }))));
  }
  yield;
  return yield* orientJob(runs);
}

function assemble(chain: Array<{ way: Way; reversed: boolean }>): TrainRun {
  const points: LocalPoint[] = [];
  const pieces: TrainRunPiece[] = [];
  let start = 0;
  for (const { way, reversed } of chain) {
    const own = reversed ? [...way.rail.points].reverse() : way.rail.points;
    // The first point of each later way is the last of the one before, within the join.
    points.push(...(points.length ? own.slice(1) : own));
    pieces.push({ railId: way.rail.id, structure: way.rail.structure, reversed, start, length: way.length });
    start += way.length;
  }
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].z - points[index - 1].z));
  }
  const ids = chain.map(({ way }) => way.rail.id).sort();
  const run: TrainRun = {
    id: ids[0], kind: chain[0].way.rail.kind, points, distances, length: distances[distances.length - 1], pieces, anchor: { railId: '', along: 0 },
  };
  run.anchor = anchorOf(run);
  return run;
}

/** The point of a run nearest the world origin (0, 0), and the way under it. */
function anchorOf(run: TrainRun): { railId: string; along: number } {
  let best = Infinity;
  let along = 0;
  for (let index = 1; index < run.points.length; index += 1) {
    const a = run.points[index - 1];
    const b = run.points[index];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lengthSq = dx * dx + dz * dz;
    const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, (-a.x * dx - a.z * dz) / lengthSq)) : 0;
    const distance = Math.hypot(a.x + dx * t, a.z + dz * t);
    if (distance < best) {
      best = distance;
      along = run.distances[index - 1] + t * Math.sqrt(lengthSq);
    }
  }
  return { railId: runPieceAt(run, along).piece.railId, along };
}

/** Each run turned to run the way its trains go: by the track beside it, else by its id. */
function* orientJob(runs: TrainRun[]): Generator<void, TrainRun[], void> {
  const segments: Array<{ run: number; ax: number; az: number; bx: number; bz: number }> = [];
  runs.forEach((run, index) => {
    for (let point = 1; point < run.points.length; point += 1) {
      const a = run.points[point - 1];
      const b = run.points[point];
      segments.push({ run: index, ax: a.x, az: a.z, bx: b.x, bz: b.z });
    }
  });
  const grid = createSpatialGrid(segments, (segment) => ({
    minX: Math.min(segment.ax, segment.bx), maxX: Math.max(segment.ax, segment.bx),
    minZ: Math.min(segment.az, segment.bz), maxZ: Math.max(segment.az, segment.bz),
  }), { cellMeters: 16 });
  yield;

  const oriented: TrainRun[] = [];
  for (let index = 0; index < runs.length; index += 1) {
    if (index > 0 && index % RUNS_PER_SLICE === 0) yield;
    const run = runs[index];
    // Votes for a track on this run's left (+1) or right (-1), looked for square across it.
    let votes = 0;
    for (let sample = 0; sample < BESIDE_SAMPLES; sample += 1) {
      const along = ((sample + 0.5) / BESIDE_SAMPLES) * run.length;
      const { point, direction } = pointAt(run, along);
      const box = { minX: point.x - TRACK_BESIDE_MAX, maxX: point.x + TRACK_BESIDE_MAX, minZ: point.z - TRACK_BESIDE_MAX, maxZ: point.z + TRACK_BESIDE_MAX };
      let nearest = Infinity;
      let side = 0;
      grid.forEachNear(box, (segment) => {
        if (segment.run === index || runs[segment.run].kind !== run.kind) return;
        const near = closestOnSegment(segment, point);
        const offsetX = near.x - point.x;
        const offsetZ = near.z - point.z;
        const distance = Math.hypot(offsetX, offsetZ);
        // Beside, not ahead: a track in line is the next run, not the other direction.
        const lateral = Math.abs(direction.z * offsetX - direction.x * offsetZ);
        if (distance < TRACK_BESIDE_MIN || distance > TRACK_BESIDE_MAX || lateral < distance * 0.9 || distance >= nearest) return;
        nearest = distance;
        // Facing along the run, +x is left when it runs +z: the runtime's forward is
        // (sin h, cos h), and its right (-cos h, sin h).
        side = direction.z * offsetX - direction.x * offsetZ > 0 ? 1 : -1;
      });
      votes += side;
    }
    const keepsRight = KEEPS_RIGHT.has(run.kind);
    let forward: boolean;
    if (votes !== 0) {
      // Keeping left, the track used is the left one: a track on this run's right means
      // this is the left one as drawn, so it runs as drawn.
      const besideOnRight = votes < 0;
      forward = keepsRight ? !besideOnRight : besideOnRight;
    } else {
      // Along the anchor way's own points or against them, by its id: as assembled, a run
      // starts from whichever end was walked from, which a rebuild can change.
      const anchorPiece = run.pieces.find((piece) => piece.railId === run.anchor.railId)!;
      forward = (hashOf(run.anchor.railId) % 2 === 0) === !anchorPiece.reversed;
    }
    oriented.push(forward ? run : reverseRun(run));
  }
  return oriented;
}

function closestOnSegment(segment: { ax: number; az: number; bx: number; bz: number }, point: LocalPoint): LocalPoint {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 1e-12 ? Math.min(1, Math.max(0, ((point.x - segment.ax) * dx + (point.z - segment.az) * dz) / lengthSq)) : 0;
  return { x: segment.ax + dx * t, z: segment.az + dz * t };
}

function reverseRun(run: TrainRun): TrainRun {
  const points = [...run.points].reverse();
  const distances = points.map((_, index) => run.length - run.distances[run.points.length - 1 - index]);
  const pieces = [...run.pieces].reverse().map((piece) => ({
    ...piece,
    reversed: !piece.reversed,
    start: run.length - piece.start - piece.length,
  }));
  return { ...run, points, distances, pieces, anchor: { railId: run.anchor.railId, along: run.length - run.anchor.along } };
}

/** The point `along` a run, and the unit direction of travel there. */
export function pointAt(run: TrainRun, along: number): { point: LocalPoint; direction: LocalPoint } {
  const { a, b, point } = locate(run, along);
  return { point, direction: unit(a, b) };
}

/** The point alone, for the cars placed every frame. */
export function runPointAt(run: TrainRun, along: number): LocalPoint {
  return locate(run, along).point;
}

function locate(run: TrainRun, along: number): { a: LocalPoint; b: LocalPoint; point: LocalPoint } {
  const { distances, points } = run;
  const clamped = Math.min(Math.max(along, 0), run.length);
  let lo = 0;
  let hi = distances.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (distances[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  const a = points[lo];
  const b = points[hi];
  const span = distances[hi] - distances[lo];
  const t = span > 1e-9 ? (clamped - distances[lo]) / span : 0;
  return { a, b, point: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t } };
}

/** The way under a point `along` a run, and how far along that way's own points it is: what
 * its height is read by (the profiles are kept per way, along its own points). */
export function runPieceAt(run: TrainRun, along: number): { piece: TrainRunPiece; railAlong: number } {
  const clamped = Math.min(Math.max(along, 0), run.length);
  let piece = run.pieces[run.pieces.length - 1];
  for (const candidate of run.pieces) {
    if (clamped <= candidate.start + candidate.length) {
      piece = candidate;
      break;
    }
  }
  const into = Math.min(Math.max(clamped - piece.start, 0), piece.length);
  return { piece, railAlong: piece.reversed ? piece.length - into : into };
}
