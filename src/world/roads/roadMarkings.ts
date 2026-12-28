/**
 * Road paint: centre lines, lane dividers and edge lines, as thin strips lying on the
 * surface they mark, and the tracks the wheels wear in each lane, a soft strip under them.
 *
 * The lines used to be painted by the road shader across each way's own width. A way was
 * a ribbon then, and its paint went wherever it did: a slip road's edge line across the
 * lane it merged into, a side street's centre line out over the road it ended on, lane
 * dashes of a roundabout's arm through its ring. Now that the ways are one surface
 * (roadSurface.ts) the paint is laid on it by one rule, for every line of every way:
 *
 *     a line is painted only where no other carriageway covers it,
 *     and a lesser street that ends on a greater one covers none inside its kerbs.
 *
 * A line inside a way's width is tested where it lies, so it stops where another road
 * crosses or joins; an edge line is tested a step outside its own kerb, so it stops for as
 * long as there is more road beside it. A junction and a roundabout are neither of them a
 * case. A merge is the one there is: two roads running on together cover each other, and by
 * the rule alone neither had a line for as long as they overlapped. The main one keeps its
 * own there, and its edge line is dashed along the lane that joins.
 *
 * Before a place its centre line does stop at, its dashes are the long ones that warn of it,
 * and a lesser street ending on a greater one that runs through has a give-way line there.
 *
 * Between two carriageways that merge or part, the asphalt that is neither's is hatched
 * (hatchedAreas.ts).
 *
 * No line runs through a zebra crossing: it stops short of the stripes and goes on past them.
 *
 * Which lines a way has is its style's layout (roadStyle.ts). Pure planning and one merged
 * geometry per build for the ways on the ground and one for those on heights of their own.
 */
import * as THREE from 'three';

import type { CrossingPlace } from './crossingIslands';
import { CHEVRON_HALF_LENGTH, hatchedAreasJob, type PaintSegment } from './hatchedAreas';
import { CROSSING_WIDTH } from './roadCrossings';
import { roadEdgesJob, type EdgePoint, type RoadEdgeSource } from './roadEdges';
import { roadRibbonFrames } from './roadRibbon';
import { onRing, type Roundabout } from './roundabouts';
import { effectiveRoadKind, getRoadFamily, PIER_KIND, ROAD_LANES, ROADS_BLEND_INTO_GROUND, roadLaneCentres, roadMarkingLines, roadMarkingsOf, roadRank, ROAD_EDGE_STRIPS, RUT_HALF_WIDTH, RUT_WEIGHT } from './roadStyle';
import { taperExtra, type WidthTaper } from './widthTapers';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** One carriageway, as the paint sees it. */
export interface MarkingWay {
  road: WorldRoad;
  /** Where the way draws in from a wider one (widthTapers.ts): its edge lines follow the kerb. */
  taper?: WidthTaper;
  /**
   * How far the way stands over the ground `along` it, and its surface height at
   * (`along`, `across` from -1 to 1), which is over (x, z): for a way on heights of its
   * own, a deck or a ramp. Null for a way on the ground, which is painted at
   * `MarkingContext.surfaceAt`.
   */
  profile: {
    liftAt(along: number): number;
    heightAt(along: number, across: number, x: number, z: number): number;
    /** Whether the deck the way is on is there at (x, z), beside the way at `along`. */
    reachesTo?(along: number, x: number, z: number): boolean;
  } | null;
}

/** Transverse stop bar painted across approaching lane(s) before a signalised crossing. */
export interface StopLine {
  x: number;
  z: number;
  /** Unit direction of traffic approaching the crossing. */
  dirX: number;
  dirZ: number;
  /** Signed lateral offsets along the road's left normal (-dirZ, dirX) where the bar begins and ends. */
  acrossStart: number;
  acrossEnd: number;
  halfWidth?: number;
}

export interface MarkingContext {
  /** The carriageway's height over (x, z) on the ground, in the frame the ground paint is
   * built in. */
  surfaceAt(x: number, z: number): number;
  /** Tunnels drawn in a tube, which take paint like any carriageway (takesMarkings). */
  drivableTunnels?: ReadonlySet<string>;
  /** The zebra crossings, which every line of their streets leaves open. */
  crossings?: readonly CrossingPlace[];
  /** Optional transverse stop lines to paint on ground approaches. */
  stopLines?: readonly StopLine[];
  /** The ground's carriageways, for the gravel and the gutters along their edges (roadEdges.ts). */
  edges?: RoadEdgeSource;
  /** The gutters along the decks' kerbs and parapets, on their own heights (deckEdges.ts). */
  deckGutters?: ReadonlyArray<readonly EdgePoint[]>;
  /** Whether the ground is asphalt at (x, z): where a hatched area may lie (hatchedAreas.ts).
   * None is painted when absent. */
  pavedAt?(x: number, z: number): boolean;
  /** The side traffic keeps to; the right when absent. */
  drivingSide?: 'left' | 'right';
  /** The roundabouts: no lines round their rings, and a give-way line at the end of every arm. */
  roundabouts?: readonly Roundabout[];
  /** Whether (x, z) is in the gap closed between two ways that part (gores.ts), where no line
   * of either runs: it is laid over their edges, and showed the ends of theirs in shreds. */
  partingAt?: (x: number, z: number) => boolean;
}

interface RoadMarkings {
  /** Paint on the ways that lie on the ground, at `surfaceAt`. */
  ground: THREE.BufferGeometry | null;
  /** Paint on the ways that stand on their own heights. */
  raised: THREE.BufferGeometry | null;
  /** Paint on the ways drawn in a tube, on their own heights: lit by the tube as the road
   * under it is (roadStyle.ts's uInTunnel). Lit by the sky with the rest of the raised
   * paint, its lines glowed in the noon sun a hundred metres under a hill. */
  tunnel: THREE.BufferGeometry | null;
  /** The gravel and dirt along the ground's carriageways, apart from the paint so that they
   * can be left out from afar (fogCull.ts's EDGE_REACH). To be drawn before it. */
  edges: THREE.BufferGeometry | null;
  /** The dirt along the decks' edges, apart likewise. */
  raisedEdges: THREE.BufferGeometry | null;
}

/** The shortest piece of a line worth painting. */
const MIN_DASH = 0.3;
/** The same of what a crossing leaves of one. */
const MIN_CUT_DASH = 1;
/** Metres between two tests of whether a line is covered: a kerb line's width, so a road
 * joining between two of them is not missed, and how close a line stops to what covers it. */
const SAMPLE_STEP = 2;
/** How far either side of a crossing's middle its street's lines stop: a little short of the
 * stripes, and inside the island's halves where there is one. */
const CROSSING_BREAK = CROSSING_WIDTH / 2 + 0.3;
/** How far outside its own kerb an edge line is tested: clear of the kerb, inside any lane
 * beside it. */
const EDGE_PROBE = 0.6;
/** A way covers a point this far inside its own kerb: two ways that only touch along their
 * kerbs do not cover each other's edge lines. */
const COVER_INSET = 0.25;
/** Two ways within this of each other in height are one surface where they overlap; a
 * road crossing over or under covers nothing. */
const SAME_LEVEL = 0.8;
/** One-way roads at least this parallel, the same way, merge or part where they overlap
 * (25 degrees). */
const MERGING = 0.9;
/** The main road's edge along a lane that joins it: a dash and a gap this long, metres, about
 * what the road authority paints between a lane and a slip road's. */
const MERGE_DASH = 3;
/** A painted stretch shorter than this is a scrap between two junctions, not a line. */
const MIN_STRETCH = 1.5;
/** A lane's wheel tracks are one strip this far either side of its middle, metres, both
 * tracks in it (roadStyle.ts's shader). */
const TRACK_HALF_WIDTH = 1.35;
/** They fade in over this far from where another road covers them: cars turn there. */
const TRACK_FADE = 8;
/** Shorter than this between two junctions there are none. */
const TRACK_MIN_STRETCH = 10;
/** And on the ground they are laid straight from bend to bend, this far apart at most: a
 * strip a lane at the lines' own SAMPLE_STEP was more of a build than every line in it. */
const TRACK_STEP = 24;
/** Cars stand, brake and pull away in the last this much of a lane before a junction, metres. */
const WAIT_REACH = 30;
/** How far before a junction a centre line's dashes warn of it, metres. */
const WARNING_REACH = 30;
/** A give-way line's triangles: as wide as this at the junction, this long toward the
 * driver they point at, and this far from one to the next, metres. */
const GIVE_WAY_BASE = 0.5;
const GIVE_WAY_LENGTH = 0.6;
const GIVE_WAY_PITCH = 0.75;
/** Clear of the road given way to by this much, and looked for no further back than this. */
const GIVE_WAY_CLEAR = 0.4;
const GIVE_WAY_REACH = 25;
/** And only where a car has room to wait behind it: this much more of the street uncovered.
 * Short of it, it is the gap between a divided road's two sides, and the teeth stood on its
 * centre line. */
const GIVE_WAY_ROOM = 5;
/** Only on roads of this rank and up does traffic give way at a line (roadRank): a tertiary.
 * Where two streets meet, it is whoever comes from the right. */
const GIVE_WAY_TO = 2;
/** A street meeting the road at less than this runs on into it, a merge (30 degrees). */
const GIVE_WAY_MAX_ALONG = 0.866;
/** A street carries on across the road it ends on in another this straight ahead (45 degrees). */
const CROSSES_ON = 0.7;
/** How far in a way's direction at its end is taken from, metres. */
const END_DIRECTION_REACH = 6;
/** Two ways share a node within this, metres. */
const SAME_NODE = 0.75;
/** Over the surface, clear of the last millimetres a bank bends it by between two points
 * of a strip. */
const PAINT_LIFT = 0.008;
/** How much wider than its line a strip is drawn, each side: room for the line's soft
 * edge at a distance, where the line itself is thinner than a pixel. */
const STRIP_MARGIN = 0.25;
/** Cell of the grid the ways' segments are looked up in, metres. */
const CELL = 16;
/** Samples painted (a line's sample each) between two yields. Counted in samples, not
 * ways: six ways was a 17ms slice where they were a motorway's kilometre-long carriageways
 * and nothing where they were cul-de-sacs. */
const SAMPLES_PER_YIELD = 1500;
/** Two one-way carriageways at least this antiparallel are a divided road's two directions. */
const MEDIAN_ANTIPARALLEL = 0.9;
/** Their centrelines this close are one carriageway mapped twice, or a merge, not a divided
 * road; this much further apart than their half-widths, neither covers the other's edge line and
 * each keeps its own. The two rules share one bound: with the median's at 1.5 m, two carriageways
 * a hand's breadth apart had both, four lines that came and went with the gap. */
const MEDIAN_MIN_SEPARATION = 1;
const MEDIAN_MAX_GAP = EDGE_PROBE - COVER_INSET;
/** Past the end of the other's piece by no more than this, metres, a point is beside the bend
 * there, on the outside of it: off both pieces, it left a gap in the line at every bend. */
const MEDIAN_BEND = 2;
/** The median's two lines: each this far either side of the middle, and this wide. */
const MEDIAN_LINE_OFFSET = 0.12;
const MEDIAN_LINE_HALF_WIDTH = 0.06;
/** A median shorter than this is two carriageways passing at a junction, not a divided road. */
const MEDIAN_MIN_STRETCH = 8;
/** What one sample of the median's search costs against SAMPLES_PER_YIELD, which is counted
 * in painted samples: a search of the cells round it is worth several. */
const MEDIAN_SAMPLE_COST = 5;

/** Whether paint belongs on a way at all: something driven on. A tunnel only when it is
 * one the world draws a tube for (tunnelScope.ts); any other is never seen. */
export function takesMarkings(road: WorldRoad, drivableTunnels?: ReadonlySet<string>): boolean {
  if (road.points.length < 2 || road.kind === PIER_KIND) return false;
  if (road.structure === 'tunnel' && !drivableTunnels?.has(road.id)) return false;
  return getRoadFamily(road.kind) !== 'path';
}

/** Nothing over a point; only lesser roads merging with the one that asks; or another road. */
const CLEAR = 0;
const JOINED = 1;
const COVERED = 2;
type Cover = typeof CLEAR | typeof JOINED | typeof COVERED;

/** A point of a divided road's middle line, and the unit across there. */
interface Middle { x: number; z: number; y: number; ax: number; az: number }

const NO_BREAKS: readonly number[] = [];

interface EndOn { rank: number; crosses: boolean }

/**
 * Plans and builds the paint for `ways`: the lines each one's style gives it, and of
 * those what no other way of `ways` covers. Every carriageway in range has to be given,
 * painted or not, since a street with no lines of its own still covers a main road's.
 */
export function* planRoadMarkingsJob(
  ways: readonly MarkingWay[],
  context: MarkingContext,
): Generator<void, RoadMarkings, void> {
  // Every way's segments in a grid, for the one question asked of them.
  const segments: PaintSegment[] = [];
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  ways.forEach(({ road }, way) => {
    let from = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length > 1e-6) {
        segments.push({ way, ax: a.x, az: a.z, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length, length, from, halfWidth: road.width / 2 });
        minX = Math.min(minX, a.x, b.x); maxX = Math.max(maxX, a.x, b.x);
        minZ = Math.min(minZ, a.z, b.z); maxZ = Math.max(maxZ, a.z, b.z);
      }
      from += length;
    }
  });
  if (segments.length === 0) {
    if (!context.stopLines?.length) return { ground: null, raised: null, tunnel: null, edges: null, raisedEdges: null };
    const ground = new StripBuffer();
    emitStopLines(ground, context.stopLines, context.surfaceAt);
    return { ground: ground.geometry(), raised: null, tunnel: null, edges: null, raisedEdges: null };
  }
  yield;
  const pad = 16;
  minX -= pad; minZ -= pad; maxX += pad; maxZ += pad;
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / CELL) + 1;
  const cells = new Map<number, number[]>();
  segments.forEach((segment, index) => {
    const bx = segment.ax + segment.dx * segment.length;
    const bz = segment.az + segment.dz * segment.length;
    const reach = segment.halfWidth;
    const fromColumn = Math.max(0, Math.floor((Math.min(segment.ax, bx) - reach - minX) / CELL));
    const toColumn = Math.min(columns - 1, Math.floor((Math.max(segment.ax, bx) + reach - minX) / CELL));
    const fromRow = Math.max(0, Math.floor((Math.min(segment.az, bz) - reach - minZ) / CELL));
    const toRow = Math.min(rows - 1, Math.floor((Math.max(segment.az, bz) + reach - minZ) / CELL));
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) {
        const key = row * columns + column;
        const cell = cells.get(key);
        if (cell) cell.push(index);
        else cells.set(key, [index]);
      }
    }
  });
  yield;

  /** Per street, how far along it each of its crossings lies. */
  const breaksOf = new Map<WorldRoad, number[]>();
  for (const { road, x, z } of context.crossings ?? []) {
    const along = alongOf(road.points, x, z);
    const breaks = breaksOf.get(road);
    if (breaks) breaks.push(along);
    else breaksOf.set(road, [along]);
  }
  let painted = 0;
  const ranks = ways.map(({ road }) => roadRank(road.kind));
  const lengths = ways.map(() => 0);
  for (const { way, from, length } of segments) lengths[way] = Math.max(lengths[way], from + length);
  /** Whether `a` is the main road of two that merge: the wider, or the one that goes on for
   * longer, as mergeLevels.ts has it. */
  const leads = (a: number, b: number): boolean => {
    const more = ways[a].road.width - ways[b].road.width || lengths[a] - lengths[b];
    return Math.abs(more) > 1e-6 ? more > 0 : ways[a].road.id < ways[b].road.id;
  };
  /** Per way, what each of its ends stands on: the rank of the greater road that runs through
   * there, and whether a street as small as this one carries on across it. Null for an end
   * on no such road, or one that runs on along it (a merge, or a road changing class). */
  const endsOn: Array<[EndOn | null, EndOn | null]> = ways.map(() => [null, null]);
  for (let way = 0; way < ways.length; way += 1) {
    const { road, profile } = ways[way];
    painted += 1;
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    for (const atStart of [true, false]) {
      const end = road.points[atStart ? 0 : road.points.length - 1];
      const inner = pointFrom(road.points, atStart, END_DIRECTION_REACH);
      const lift = profile ? profile.liftAt(atStart ? 0 : lengths[way]) : 0;
      let arms = 0;
      let rank = 0;
      let along = false;
      let crosses = false;
      for (const at of cells.get(Math.floor((end.z - minZ) / CELL) * columns + Math.floor((end.x - minX) / CELL)) ?? []) {
        const segment = segments[at];
        if (segment.way === way) continue;
        for (const reach of [0, segment.length]) {
          if (Math.hypot(segment.ax + segment.dx * reach - end.x, segment.az + segment.dz * reach - end.z) > SAME_NODE) continue;
          const other = ways[segment.way].profile;
          if (Math.abs((other ? other.liftAt(segment.from + reach) : 0) - lift) > SAME_LEVEL) continue;
          const turn = (inner.dx * segment.dx + inner.dz * segment.dz) * (reach === 0 ? 1 : -1);
          if (ranks[segment.way] <= ranks[way]) {
            if (turn < -CROSSES_ON) crosses = true;
            continue;
          }
          arms += 1;
          rank = Math.max(rank, ranks[segment.way]);
          if (Math.abs(turn) > GIVE_WAY_MAX_ALONG) along = true;
        }
      }
      if (arms >= 2 && !along) endsOn[way][atStart ? 0 : 1] = { rank, crosses };
    }
  }
  /** The roundabout each way goes round some of, or ends on. */
  const roundOf = new Map<WorldRoad, Roundabout[]>();
  for (const roundabout of context.roundabouts ?? []) {
    for (const road of roundabout.roads) roundOf.set(road, [...(roundOf.get(road) ?? []), roundabout]);
  }
  if (context.roundabouts?.length) {
    // An arm gives way whatever its class, and however it curves in.
    ways.forEach(({ road }, way) => {
      for (const atStart of [true, false]) {
        const end = road.points[atStart ? 0 : road.points.length - 1];
        const on = context.roundabouts!.find((roundabout) => onRing(roundabout, end));
        if (!on) continue;
        const out = pointFrom(road.points, atStart, END_DIRECTION_REACH);
        if (Math.hypot(out.x - on.centre.x, out.z - on.centre.z) < on.radius + 1) continue;
        endsOn[way][atStart ? 0 : 1] = { rank: Math.max(GIVE_WAY_TO, ranks[way]), crosses: false };
      }
    });
  }
  yield;
  /** What of the ways other than `self`, running (dirX, dirZ) here, covers (x, z), at `lift` over the ground. Within a
   * segment's own length, not round its ends: the way a road carries on into past its last
   * point does not cover the end of it. A line `inside` its kerbs runs on past a lesser
   * street that ends there (endsOn). */
  // `self` is -1 for the edge of the surface itself, which any way at all covers.
  const covered = (self: number, x: number, z: number, lift: number, dirX: number, dirZ: number, inside = false): Cover => {
    if (x < minX || x > maxX || z < minZ || z > maxZ) return CLEAR;
    const cell = cells.get(Math.floor((z - minZ) / CELL) * columns + Math.floor((x - minX) / CELL));
    if (!cell) return CLEAR;
    let cover: Cover = CLEAR;
    for (const index of cell) {
      const segment = segments[index];
      if (segment.way === self) continue;
      const px = x - segment.ax;
      const pz = z - segment.az;
      const along = px * segment.dx + pz * segment.dz;
      if (along < 0 || along > segment.length) continue;
      if (Math.abs(px * segment.dz - pz * segment.dx) > segment.halfWidth - COVER_INSET) continue;
      if (self >= 0 && inside && ranks[segment.way] < ranks[self]) {
        const [start, finish] = endsOn[segment.way];
        const from = segment.from + along;
        if ((start && !start.crosses && from < ways[self].road.width) || (finish && !finish.crosses && lengths[segment.way] - from < ways[self].road.width)) continue;
      }
      const other = ways[segment.way].profile;
      if (Math.abs((other ? other.liftAt(segment.from + along) : 0) - lift) > SAME_LEVEL) continue;
      if (self < 0) return COVERED;
      const mine = ways[self].road.oneway;
      const theirs = ways[segment.way].road.oneway;
      if (!mine || !theirs || (dirX * segment.dx + dirZ * segment.dz) * mine * theirs < MERGING || !leads(self, segment.way)) return COVERED;
      cover = JOINED;
    }
    return cover;
  };

  const ground = new StripBuffer();
  const raised = new StripBuffer();
  const tunnel = new StripBuffer();
  const edges = new StripBuffer();
  const raisedEdges = new StripBuffer();
  for (const points of context.deckGutters ?? []) {
    const { half, middle, weight } = ROAD_EDGE_STRIPS.gutter;
    raisedEdges.begin();
    for (const { x, y, z, outX, outZ, strength } of points) raisedEdges.edge(x + outX * middle, y! + PAINT_LIFT, z + outZ * middle, outX, outZ, half, weight, strength);
    painted += points.length * 2;
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
  }
  if (context.edges) {
    const runs = yield* roadEdgesJob(context.edges, (x, z) => covered(-1, x, z, 0, 0, 0) !== CLEAR);
    for (const { kind, points } of runs) {
      if (kind === 'verge' && !ROADS_BLEND_INTO_GROUND) continue;
      const { half, middle, weight } = ROAD_EDGE_STRIPS[kind];
      edges.begin();
      for (const { x, z, outX, outZ, strength } of points) {
        const cx = x + outX * middle;
        const cz = z + outZ * middle;
        edges.edge(cx, context.surfaceAt(cx, cz) + PAINT_LIFT, cz, outX, outZ, half, weight, strength);
      }
      painted += points.length * 2;
      if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    }
  }
  for (let way = 0; way < ways.length; way += 1) {
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    const { road, profile, taper } = ways[way];
    if (!takesMarkings(road, context.drivableTunnels)) continue;
    const markings = roadMarkingsOf(road.kind);
    // Gravel has no paint, and one pair of ruts down its middle whichever way they drive.
    const unpaved = effectiveRoadKind(road) === 'path';
    const lines = unpaved ? [] : roadMarkingLines(markings, road.width, road.oneway ? ROAD_LANES.oneWay : ROAD_LANES.style);
    const lanes = unpaved ? (profile ? [] : [0]) : roadLaneCentres(road);
    const breaks = breaksOf.get(road) ?? NO_BREAKS;
    const rings = roundOf.get(road);
    if (lines.length === 0 && lanes.length === 0) continue;
    const half = road.width / 2;
    const frames = roadRibbonFrames(road.points as LocalPoint[], road.width);
    // Where the way is sampled: its own points, and between two of them every SAMPLE_STEP.
    const alongs: number[] = [];
    const xs: number[] = [];
    const zs: number[] = [];
    // The across direction at each sample, a half-width long, as the ribbon's own miter.
    const ox: number[] = [];
    const oz: number[] = [];
    /** Whether a sample is one of the way's own points. */
    const corners: boolean[] = [];
    let walked = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
      for (let step = 0; step < steps; step += 1) {
        const t = step / steps;
        alongs.push(walked + length * t);
        corners.push(step === 0);
        xs.push(a.x + (b.x - a.x) * t);
        zs.push(a.z + (b.z - a.z) * t);
        ox.push(frames[index].offsetX + (frames[index + 1].offsetX - frames[index].offsetX) * t);
        oz.push(frames[index].offsetZ + (frames[index + 1].offsetZ - frames[index].offsetZ) * t);
      }
      walked += length;
    }
    const last = road.points.length - 1;
    alongs.push(walked);
    corners.push(true);
    xs.push(road.points[last].x);
    zs.push(road.points[last].z);
    ox.push(frames[last].offsetX);
    oz.push(frames[last].offsetZ);
    painted += alongs.length * (lines.length + lanes.length + 1);

    const inTube = road.structure === 'tunnel' && context.drivableTunnels?.has(road.id) === true;
    const into = profile ? (inTube ? tunnel : raised) : ground;
    const heightAt = (sample: number, across: number, x: number, z: number) => (profile
      ? profile.heightAt(alongs[sample], across, x, z)
      : context.surfaceAt(x, z)) + PAINT_LIFT;
    // The wheel tracks first, under the lines: they are strips of one mesh, drawn in order.
    for (const lane of lanes) {
      const across = lane / half;
      const isCovered = (sample: number) => {
        const unit = Math.hypot(ox[sample], oz[sample]) || 1;
        const from = Math.max(0, sample - 1);
        const to = Math.min(alongs.length - 1, sample + 1);
        const sign = (xs[to] - xs[from]) * oz[sample] - (zs[to] - zs[from]) * ox[sample] >= 0 ? 1 : -1;
        return covered(way, xs[sample] + ox[sample] * across, zs[sample] + oz[sample] * across, profile ? profile.liftAt(alongs[sample]) : 0,
          (sign * oz[sample]) / unit, (-sign * ox[sample]) / unit, true) !== CLEAR;
      };
      let start = -1;
      for (let sample = 0; sample <= alongs.length; sample += 1) {
        const open = sample < alongs.length && !isCovered(sample);
        if (open && start < 0) start = sample;
        if (open || start < 0) continue;
        const end = sample - 1;
        const [from, to] = [alongs[start], alongs[end]];
        // At the way's own end the next one's tracks carry on.
        const fadesIn = start > 0;
        const fadesOut = end < alongs.length - 1;
        if (to - from >= TRACK_MIN_STRETCH || (!fadesIn && !fadesOut)) {
          const fade = Math.min(TRACK_FADE, (to - from) / 2);
          (unpaved ? edges : into).begin();
          // Which way the lane is driven, and so which of its ends is waited at: both where a
          // street is one lane for the two of them.
          const middle = Math.min(alongs.length - 2, start);
          const onRight = ((xs[middle + 1] - xs[middle]) * oz[middle] - (zs[middle + 1] - zs[middle]) * ox[middle]) * lane;
          const heading = road.oneway || (lane === 0 ? 0 : Math.sign(onRight) * (context.drivingSide === 'left' ? -1 : 1));
          const waits = (at: number) => Math.max(
            fadesOut && heading >= 0 ? 1 - (to - at) / WAIT_REACH : 0,
            fadesIn && heading <= 0 ? 1 - (at - from) / WAIT_REACH : 0,
            0,
          );
          let laid = -Infinity;
          for (let at = start; at <= end; at += 1) {
            const inFade = (fadesIn && alongs[at] - from <= fade + SAMPLE_STEP) || (fadesOut && to - alongs[at] <= fade + SAMPLE_STEP);
            if (at > start && at < end && !profile && !corners[at] && !inFade && alongs[at] - laid < TRACK_STEP) continue;
            laid = alongs[at];
            const unit = Math.hypot(ox[at], oz[at]) || 1;
            const x = xs[at] + ox[at] * across;
            const z = zs[at] + oz[at] * across;
            const strength = Math.min(fadesIn ? (laid - from) / fade : 1, fadesOut ? (to - laid) / fade : 1, 1);
            if (unpaved) edges.edge(x, heightAt(at, across, x, z), z, ox[at] / unit, oz[at] / unit, RUT_HALF_WIDTH, RUT_WEIGHT, strength);
            else into.track(x, heightAt(at, across, x, z), z, ox[at] / unit, oz[at] / unit, TRACK_HALF_WIDTH, strength, waits(laid));
          }
        }
        start = -1;
      }
    }
    for (const line of lines) {
      const across = line.offset / half;
      const edge = Math.abs(line.offset) > half - markings.edgeInset - 1e-6 && markings.edgeInset > 0;
      // An edge line is asked about a step outside its kerb; any other where it lies.
      const probe = edge ? (half + EDGE_PROBE) / half * Math.sign(line.offset) : across;
      /** How much further out an edge line lies `along`, as a share of the half-width. */
      const outAt = (along: number) => (edge && taper ? taperExtra(taper, half, walked, along) / half * Math.sign(line.offset) : 0);
      const covers: Cover[] = [];
      for (let sample = 0; sample < alongs.length; sample += 1) {
        // Traffic goes round one behind the other: the ring's own dashes, between one arm's
        // mouth and the next, were stray strokes going nowhere.
        if (!edge && rings?.some((ring) => onRing(ring, { x: xs[sample], z: zs[sample] }))) {
          covers.push(COVERED);
          continue;
        }
        if (context.partingAt?.(xs[sample] + ox[sample], zs[sample] + oz[sample])) {
          covers.push(COVERED);
          continue;
        }
        // Its direction, square to the offset, which is to the left of it.
        const unit = Math.hypot(ox[sample], oz[sample]) || 1;
        const from = Math.max(0, sample - 1);
        const to = Math.min(alongs.length - 1, sample + 1);
        const out = outAt(alongs[sample]);
        const sign = (xs[to] - xs[from]) * oz[sample] - (zs[to] - zs[from]) * ox[sample] >= 0 ? 1 : -1;
        covers.push(covered(way, xs[sample] + ox[sample] * (probe + out), zs[sample] + oz[sample] * (probe + out), profile ? profile.liftAt(alongs[sample]) : 0,
          (sign * oz[sample]) / unit, (-sign * ox[sample]) / unit, !edge));
      }
      const ownDash = line.dashed ? (edge ? 0 : line.offset === 0 && !road.oneway ? markings.centreDash : markings.laneDash) : 0;
      const ownGap = line.offset === 0 && !road.oneway ? markings.centreGap : markings.laneGap;
      /** Which kind of line a sample is on: 0 for none, its own, or an edge along a merge. */
      const kindAt = (sample: number) => (covers[sample] === COVERED ? 0 : edge && covers[sample] === JOINED ? 2 : 1);
      // Each run of samples of a kind is a stretch of line; a dashed one is cut into its
      // dashes, counted from the way's own start so they do not shift with the run.
      let start = -1;
      for (let sample = 0; sample <= alongs.length; sample += 1) {
        const kind = sample < alongs.length ? kindAt(sample) : 0;
        if (start >= 0 && kind === kindAt(start)) continue;
        const next = kind ? sample : -1;
        if (start < 0) { start = next; continue; }
        const joined = kindAt(start) === 2;
        const dash = joined ? MERGE_DASH : ownDash;
        const gap = joined ? MERGE_DASH : ownGap;
        const end = sample - 1;
        if (alongs[end] - alongs[start] >= MIN_STRETCH) {
          const strip = (from: number, to: number) => {
            for (const [a, b] of openStretches(from, to, breaks)) stripBetween(a, b);
          };
          const stripBetween = (from: number, to: number) => {
            into.begin();
            const put = (sampleIndex: number, at: number) => {
              // Between two samples: both ends of the stretch are samples, a dash's are not.
              const next = Math.min(alongs.length - 1, sampleIndex + 1);
              const span = alongs[next] - alongs[sampleIndex];
              const t = span > 1e-9 ? (at - alongs[sampleIndex]) / span : 0;
              const cx = xs[sampleIndex] + (xs[next] - xs[sampleIndex]) * t;
              const cz = zs[sampleIndex] + (zs[next] - zs[sampleIndex]) * t;
              const ax = ox[sampleIndex] + (ox[next] - ox[sampleIndex]) * t;
              const az = oz[sampleIndex] + (oz[next] - oz[sampleIndex]) * t;
              const unit = Math.hypot(ax, az) || 1;
              const reach = across + outAt(at);
              const x = cx + ax * reach;
              const z = cz + az * reach;
              const y = heightAt(sampleIndex, across, x, z);
              into.pair(x, y, z, ax / unit, az / unit, line.halfWidth);
            };
            let sampleIndex = start;
            while (sampleIndex < end && alongs[sampleIndex + 1] <= from) sampleIndex += 1;
            put(sampleIndex, from);
            for (let inner = sampleIndex + 1; inner <= end && alongs[inner] < to - 1e-6; inner += 1) {
              if (alongs[inner] > from + 1e-6) put(inner, alongs[inner]);
              sampleIndex = inner;
            }
            while (sampleIndex < end && alongs[sampleIndex + 1] <= to - 1e-6) sampleIndex += 1;
            put(sampleIndex, to);
          };
          if (dash > 0) {
            const period = dash + gap;
            // The centre line's dashes and gaps change places where it is about to stop: at
            // a road that covers it, not at the way's own end, where the next carries it on.
            const centre = line.offset === 0 && !road.oneway;
            const warnFrom = centre && start > 0 ? alongs[start] + WARNING_REACH : -Infinity;
            const warnTo = centre && end < alongs.length - 1 ? alongs[end] - WARNING_REACH : Infinity;
            for (let at = Math.floor(alongs[start] / period) * period; at < alongs[end]; at += period) {
              const warns = at < warnFrom || at + dash > warnTo;
              const from = Math.max(at, alongs[start]);
              const to = Math.min(at + (warns ? gap : dash), alongs[end]);
              if (to - from > MIN_DASH) strip(from, to);
            }
          } else {
            strip(alongs[start], alongs[end]);
          }
        }
        start = next;
      }
    }
  }
  // The line down a divided road's middle. Two opposite one-way carriageways close enough to
  // overlap are one surface, and each one's edge line on the side of the other is covered by
  // it (the rule above), so they read as one wide road of lanes going nowhere in particular.
  // A double line where the two meet between their centrelines, painted from the earlier.
  for (let way = 0; way < ways.length; way += 1) {
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    const { road, profile } = ways[way];
    if (!road.oneway || !takesMarkings(road, context.drivableTunnels)) continue;
    if (roadMarkingLines(roadMarkingsOf(road.kind), road.width, ROAD_LANES.oneWay).length === 0) continue;
    const half = road.width / 2;
    const frames = roadRibbonFrames(road.points as LocalPoint[], road.width);
    const inTube = road.structure === 'tunnel' && context.drivableTunnels?.has(road.id) === true;
    const into = profile ? (inTube ? tunnel : raised) : ground;
    /** Each sample's median point and the unit across there, or null with no partner. */
    const middles: Array<Middle | null> = [];
    const alongs: number[] = [];
    let walked = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const dirX = ((b.x - a.x) / length) * road.oneway;
      const dirZ = ((b.z - a.z) / length) * road.oneway;
      const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
      for (let step = 0; step <= steps; step += 1) {
        // A segment's last sample is the next one's first: taken once, from the last segment.
        if (step === steps && index < road.points.length - 2) continue;
        const t = step / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const along = walked + length * t;
        const lift = profile ? profile.liftAt(along) : 0;
        // Each sample asks the grid round it, a few cells of segments: by the sample, not
        // the way, or a motorway's carriageway was one slice of 6 ms.
        painted += MEDIAN_SAMPLE_COST;
        if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
        alongs.push(along);
        let best: { distance: number; px: number; pz: number; otherHalf: number } | null = null;
        const reach = half + MEDIAN_MAX_GAP;
        const fromColumn = Math.max(0, Math.floor((x - reach - minX) / CELL));
        const toColumn = Math.min(columns - 1, Math.floor((x + reach - minX) / CELL));
        const fromRow = Math.max(0, Math.floor((z - reach - minZ) / CELL));
        const toRow = Math.min(rows - 1, Math.floor((z + reach - minZ) / CELL));
        for (let row = fromRow; row <= toRow; row += 1) {
          for (let column = fromColumn; column <= toColumn; column += 1) {
            for (const at of cells.get(row * columns + column) ?? []) {
              const segment = segments[at];
              // The pair is painted from its earlier way only.
              if (segment.way <= way) continue;
              const other = ways[segment.way];
              if (!other.road.oneway || !takesMarkings(other.road, context.drivableTunnels)) continue;
              if ((segment.dx * dirX + segment.dz * dirZ) * other.road.oneway > -MEDIAN_ANTIPARALLEL) continue;
              const px = x - segment.ax;
              const pz = z - segment.az;
              const ahead = px * segment.dx + pz * segment.dz;
              if (ahead < -MEDIAN_BEND || ahead > segment.length + MEDIAN_BEND) continue;
              const on = Math.max(0, Math.min(segment.length, ahead));
              const distance = Math.hypot(px - segment.dx * on, pz - segment.dz * on);
              if (distance < MEDIAN_MIN_SEPARATION || distance > half + segment.halfWidth + MEDIAN_MAX_GAP) continue;
              if (Math.abs((other.profile ? other.profile.liftAt(segment.from + on) : 0) - lift) > SAME_LEVEL) continue;
              if (best && distance >= best.distance) continue;
              best = { distance, px: segment.ax + segment.dx * on, pz: segment.az + segment.dz * on, otherHalf: segment.halfWidth };
            }
          }
        }
        if (!best) {
          middles.push(null);
          continue;
        }
        // Where the two meet, each its share of what lies between their centrelines: halfway
        // when they are as wide, and off the middle toward the narrower when not.
        const share = half / (half + best.otherHalf);
        const mx = x + (best.px - x) * share;
        const mz = z + (best.pz - z) * share;
        const ax = frames[index].offsetX + (frames[index + 1].offsetX - frames[index].offsetX) * t;
        const az = frames[index].offsetZ + (frames[index + 1].offsetZ - frames[index].offsetZ) * t;
        const unit = Math.hypot(ax, az) || 1;
        // Across the way as a fraction of its half-width, for its own surface's height there.
        const across = Math.max(-1, Math.min(1, ((mx - x) * ax + (mz - z) * az) / (unit * half)));
        const y = (profile ? profile.heightAt(along, across, mx, mz) : context.surfaceAt(mx, mz)) + PAINT_LIFT;
        middles.push({ x: mx, z: mz, y, ax: ax / unit, az: az / unit });
      }
      walked += length;
    }
    let start = -1;
    for (let sample = 0; sample <= middles.length; sample += 1) {
      const here = sample < middles.length ? middles[sample] : null;
      if (here && start < 0) start = sample;
      if (here || start < 0) continue;
      const end = sample - 1;
      if (alongs[end] - alongs[start] >= MEDIAN_MIN_STRETCH) {
        for (const offset of [-MEDIAN_LINE_OFFSET, MEDIAN_LINE_OFFSET]) {
          for (const [from, to] of openStretches(alongs[start], alongs[end], breaksOf.get(road) ?? NO_BREAKS)) {
            into.begin();
            const put = (a: Middle, b: Middle, t: number) => into.pair(
              a.x + (b.x - a.x) * t + a.ax * offset, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t + a.az * offset,
              a.ax, a.az, MEDIAN_LINE_HALF_WIDTH,
            );
            for (let at = start; at < end; at += 1) {
              const [a, b] = [middles[at], middles[at + 1]];
              if (!a || !b || alongs[at + 1] <= from || alongs[at] >= to) continue;
              const span = alongs[at + 1] - alongs[at];
              put(a, b, Math.max(0, (from - alongs[at]) / span));
              // A sample's own pair is the next span's first.
              if (at + 1 === end || alongs[at + 1] >= to) put(a, b, Math.min(1, (to - alongs[at]) / span));
            }
          }
        }
      }
      start = -1;
    }
  }

  // The wedge of asphalt between two carriageways that merge or part.
  const near = (x: number, z: number, reach: number): PaintSegment[] => {
    const found: PaintSegment[] = [];
    const [fromRow, toRow] = [Math.max(0, Math.floor((z - reach - minZ) / CELL)), Math.min(rows - 1, Math.floor((z + reach - minZ) / CELL))];
    const [fromColumn, toColumn] = [Math.max(0, Math.floor((x - reach - minX) / CELL)), Math.min(columns - 1, Math.floor((x + reach - minX) / CELL))];
    for (let row = fromRow; row <= toRow; row += 1) {
      for (let column = fromColumn; column <= toColumn; column += 1) {
        for (const at of cells.get(row * columns + column) ?? []) found.push(segments[at]);
      }
    }
    return found;
  };
  const liftOf = (way: number, along: number) => ways[way].profile?.liftAt(along) ?? 0;
  const chevrons = yield* hatchedAreasJob(ways, lengths, {
    near,
    sameLevel: (way, along, other, otherAlong) => Math.abs(liftOf(way, along) - liftOf(other, otherAlong)) <= SAME_LEVEL,
    bare: (way, along, x, z) => {
      const { profile } = ways[way];
      if (!(profile ? profile.reachesTo?.(along, x, z) : context.pavedAt?.(x, z))) return false;
      return covered(-1, x, z, liftOf(way, along), 0, 0) === CLEAR;
    },
  });
  for (const { way, points, dirX, dirZ } of chevrons) {
    painted += points.length;
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    const { profile } = ways[way];
    const into = profile ? raised : ground;
    into.begin();
    // Laid from the left line to the right one, so its side points back for the strip to face up.
    for (const { x, z, along } of points) {
      into.pair(x, (profile ? profile.heightAt(along, 0, x, z) : context.surfaceAt(x, z)) + PAINT_LIFT, z, -dirX, -dirZ, CHEVRON_HALF_LENGTH);
    }
  }
  yield;

  // The give-way lines, where traffic comes to the end of a street on a greater road that runs
  // through it: across the lane that arrives, as near the road as nothing covers it. Not
  // where lights stop it, which have their own line.
  for (let way = 0; way < ways.length; way += 1) {
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    const { road, profile } = ways[way];
    if (!takesMarkings(road) || road.structure === 'bridge') continue;
    // The gap through the middle of a divided road: nobody lives between its two sides.
    if (endsOn[way][0] && endsOn[way][1] && lengths[way] < GIVE_WAY_REACH) continue;
    const half = road.width / 2;
    for (const atStart of [true, false]) {
      // One-way out of the junction: nobody arrives here.
      if (road.oneway === (atStart ? 1 : -1)) continue;
      const onto = endsOn[way][atStart ? 0 : 1];
      if (ranks[way] < 1 || !onto || onto.rank < GIVE_WAY_TO) continue;
      painted += 1;
      const end = road.points[atStart ? 0 : road.points.length - 1];
      const inner = pointFrom(road.points, atStart, END_DIRECTION_REACH);
      // Toward the junction; the lane arriving lies on the driver's own side of the middle.
      const dirX = -inner.dx;
      const dirZ = -inner.dz;
      const right = context.drivingSide === 'left' ? -1 : 1;
      const [laneFrom, laneTo] = road.oneway ? [-half + 0.2, half - 0.2] : right > 0 ? [0.2, half - 0.2] : [-half + 0.2, -0.2];
      const count = Math.floor((laneTo - laneFrom + GIVE_WAY_PITCH - GIVE_WAY_BASE) / GIVE_WAY_PITCH);
      if (count < 2) continue;
      const limit = Math.min(GIVE_WAY_REACH, lengths[way] / 2);
      for (let back = 0; back < limit; back += 0.5) {
        painted += 3;
        const at = pointFrom(road.points, atStart, back + GIVE_WAY_CLEAR);
        const lift = profile ? profile.liftAt(atStart ? back : lengths[way] - back) : 0;
        const clearAt = (point: LocalPoint, across: number) => covered(way, point.x - dirZ * across, point.z + dirX * across, lift, dirX, dirZ) === CLEAR;
        if (![laneFrom, (laneFrom + laneTo) / 2, laneTo].every((across) => clearAt(at, across))) continue;
        const room = [0.4, 0.7, 1].every((share) => clearAt(pointFrom(road.points, atStart, Math.min(lengths[way], back + GIVE_WAY_CLEAR + GIVE_WAY_ROOM * share)), (laneFrom + laneTo) / 2));
        if (!room) continue;
        const stopped = context.stopLines?.some((stop) => Math.hypot(stop.x - end.x, stop.z - end.z) < GIVE_WAY_REACH
          && stop.dirX * dirX + stop.dirZ * dirZ > 0.5);
        if (stopped) break;
        const first = (laneFrom + laneTo - (count - 1) * GIVE_WAY_PITCH) / 2;
        for (let tooth = 0; tooth < count; tooth += 1) {
          const across = first + tooth * GIVE_WAY_PITCH;
          const into = profile ? raised : ground;
          into.begin();
          for (const t of [0, 1]) {
            const x = at.x - dirX * GIVE_WAY_LENGTH * t - dirZ * across;
            const z = at.z - dirZ * GIVE_WAY_LENGTH * t + dirX * across;
            const distance = back + GIVE_WAY_CLEAR + GIVE_WAY_LENGTH * t;
            const side = (atStart ? -1 : 1) * across / half;
            const y = (profile ? profile.heightAt(atStart ? distance : lengths[way] - distance, side, x, z) : context.surfaceAt(x, z)) + PAINT_LIFT;
            into.pair(x, y, z, dirZ, -dirX, (GIVE_WAY_BASE / 2) * (1 - t), GIVE_WAY_BASE / 2 + STRIP_MARGIN);
          }
        }
        break;
      }
    }
  }

  if (context.stopLines?.length) {
    emitStopLines(ground, context.stopLines, context.surfaceAt);
  }
  return { ground: ground.geometry(), raised: raised.geometry(), tunnel: tunnel.geometry(), edges: edges.geometry(), raisedEdges: raisedEdges.geometry() };
}

/** How far along a polyline its point nearest (x, z) lies. */
function alongOf(points: readonly LocalPoint[], x: number, z: number): number {
  let best = Infinity;
  let found = 0;
  let walked = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index];
    const b = points[index + 1];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-6) continue;
    const on = Math.max(0, Math.min(length, ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / length));
    const away = Math.hypot(a.x + ((b.x - a.x) * on) / length - x, a.z + ((b.z - a.z) * on) / length - z);
    if (away < best) { best = away; found = walked + on; }
    walked += length;
  }
  return found;
}

/** What of a line's stretch `from` to `to` lies outside the crossings at `breaks`. */
function openStretches(from: number, to: number, breaks: readonly number[]): Array<[number, number]> {
  let open: Array<[number, number]> = [[from, to]];
  for (const at of breaks) {
    if (at + CROSSING_BREAK <= from || at - CROSSING_BREAK >= to) continue;
    open = open.flatMap(([a, b]): Array<[number, number]> => [[a, Math.min(b, at - CROSSING_BREAK)], [Math.max(a, at + CROSSING_BREAK), b]]);
  }
  // A dash cut to a stub beside the stripes reads as one more of them.
  return open.length > 1 || open[0][0] !== from || open[0][1] !== to ? open.filter(([a, b]) => b - a > MIN_CUT_DASH) : open;
}

/** The point `distance` in along a polyline from one of its ends, and the unit direction
 * from that end to it. */
function pointFrom(points: readonly LocalPoint[], atStart: boolean, distance: number): { x: number; z: number; dx: number; dz: number } {
  const at = (index: number) => points[atStart ? index : points.length - 1 - index];
  let left = distance;
  let { x, z } = at(0);
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = at(index);
    const b = at(index + 1);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    if (length < 1e-6) continue;
    const t = Math.min(1, left / length);
    x = a.x + (b.x - a.x) * t;
    z = a.z + (b.z - a.z) * t;
    left -= length;
    if (left <= 0) break;
  }
  const run = Math.hypot(x - at(0).x, z - at(0).z);
  if (run > 1e-6) return { x, z, dx: (x - at(0).x) / run, dz: (z - at(0).z) / run };
  const first = Math.hypot(at(1).x - at(0).x, at(1).z - at(0).z) || 1;
  return { x, z, dx: (at(1).x - at(0).x) / first, dz: (at(1).z - at(0).z) / first };
}

const STOP_LINE_HALF_WIDTH = 0.22;

function emitStopLines(
  ground: StripBuffer,
  stopLines: readonly StopLine[],
  surfaceAt: MarkingContext['surfaceAt'],
): void {
  for (const stop of stopLines) {
    const length = Math.abs(stop.acrossEnd - stop.acrossStart);
    if (length < 0.5) continue;
    // Left normal to approaching traffic; the stop line runs transversely along it while
    // its thickness runs along (dirX, dirZ).
    const nx = -stop.dirZ;
    const nz = stop.dirX;
    const half = stop.halfWidth ?? STOP_LINE_HALF_WIDTH;
    const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
    ground.begin();
    for (let step = 0; step <= steps; step += 1) {
      const across = stop.acrossStart + (stop.acrossEnd - stop.acrossStart) * (step / steps);
      const x = stop.x + nx * across;
      const z = stop.z + nz * across;
      ground.pair(x, surfaceAt(x, z) + PAINT_LIFT, z, stop.dirX, stop.dirZ, half);
    }
  }
}

/** Strips of paint, each a row of pairs of vertices either side of a line, as one
 * geometry with the road shader's attributes: an unworn surface that fades at its edges. */
class StripBuffer {
  private readonly positions: number[] = [];
  private readonly across: number[] = [];
  private readonly halfLines: number[] = [];
  private readonly halves: number[] = [];
  /** 1 for paint, 0 for wheel tracks, below that a road's edge (ROAD_EDGE_STRIPS); and how much of either is there. */
  private readonly weights: number[] = [];
  private readonly strengths: number[] = [];
  private readonly indices: number[] = [];
  private stripStart = 0;

  /** Starts a strip: the pairs put after this are joined to each other, not to the last. */
  begin(): void {
    this.stripStart = this.positions.length / 3;
  }

  /** A pair of vertices either side of (x, y, z) along the unit direction (`sideX`,
   * `sideZ`), for a line `halfLine` either side of it. The strip is STRIP_MARGIN wider
   * than the line each side: the shader paints the line's share of each pixel within it.
   * A line that narrows along its strip keeps the strip's own `half` as wide throughout:
   * narrowed with it, the shader's across coordinate bent within each triangle, and a
   * give-way tooth came out leaning. */
  pair(x: number, y: number, z: number, sideX: number, sideZ: number, halfLine: number, half = halfLine + STRIP_MARGIN): void {
    this.put(x, y, z, sideX, sideZ, halfLine, half, 1, 1);
  }

  /** The same of a lane's wheel tracks, `strength` of them from 0 to 1, and how much cars
   * wait there, in the place of a line's half-width. */
  track(x: number, y: number, z: number, sideX: number, sideZ: number, half: number, strength: number, waits: number): void {
    this.put(x, y, z, sideX, sideZ, waits, half, 0, strength);
  }

  /** The same of what lies along a carriageway's edge. */
  edge(x: number, y: number, z: number, outX: number, outZ: number, half: number, weight: number, strength: number): void {
    this.put(x, y, z, outX, outZ, half, half, weight, strength);
  }

  private put(x: number, y: number, z: number, sideX: number, sideZ: number, halfLine: number, half: number, weight: number, strength: number): void {
    const at = this.positions.length / 3;
    this.positions.push(x + sideX * half, y, z + sideZ * half, x - sideX * half, y, z - sideZ * half);
    this.across.push(1, -1);
    this.halfLines.push(halfLine, halfLine);
    this.halves.push(half, half);
    this.weights.push(weight, weight);
    this.strengths.push(strength, strength);
    if (at > this.stripStart) this.indices.push(at - 2, at + 1, at - 1, at - 2, at, at + 1);
  }

  geometry(): THREE.BufferGeometry | null {
    if (this.indices.length === 0) return null;
    const count = this.positions.length / 3;
    const uvs = new Float32Array(count * 3);
    const sides = new Float32Array(count * 3);
    const paint = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      // The line's half-width and where across the strip this is, for the shader's
      // coverage (roadStyle.ts's uPaintLine); a line is opaque along its whole length.
      uvs[index * 3] = this.halfLines[index];
      uvs[index * 3 + 1] = this.across[index];
      uvs[index * 3 + 2] = this.strengths[index];
      // The strip's own half-width, which the across coordinate is a fraction of.
      sides[index * 3 + 1] = this.halves[index];
      paint[index * 3] = this.weights[index];
      paint[index * 3 + 2] = 1;
      normals[index * 3 + 1] = 1;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.positions), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setAttribute('aRoadUV', new THREE.BufferAttribute(uvs, 3));
    geometry.setAttribute('aRoadSide', new THREE.BufferAttribute(sides, 3));
    geometry.setAttribute('aRoadPaint', new THREE.BufferAttribute(paint, 3));
    geometry.setIndex(count > 65_535 ? new THREE.BufferAttribute(new Uint32Array(this.indices), 1) : new THREE.BufferAttribute(new Uint16Array(this.indices), 1));
    return geometry;
  }
}
