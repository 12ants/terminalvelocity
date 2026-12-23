/**
 * Road paint: centre lines, lane dividers and edge lines, as thin strips lying on the
 * surface they mark.
 *
 * The lines used to be painted by the road shader across each way's own width. A way was
 * a ribbon then, and its paint went wherever it did: a slip road's edge line across the
 * lane it merged into, a side street's centre line out over the road it ended on, lane
 * dashes of a roundabout's arm through its ring. Now that the ways are one surface
 * (roadSurface.ts) the paint is laid on it by one rule, for every line of every way:
 *
 *     a line is painted only where no other carriageway covers it.
 *
 * A line inside a way's width is tested where it lies, so it stops where another road
 * crosses or joins; an edge line is tested a step outside its own kerb, so it stops for as
 * long as there is more road beside it. A junction and a roundabout are neither of them a
 * case. A merge is the one there is: two roads running on together cover each other, and by
 * the rule alone neither had a line for as long as they overlapped. The main one keeps its
 * own there, and its edge line is dashed along the lane that joins.
 *
 * Which lines a way has is its style's layout (roadStyle.ts). Pure planning and one merged
 * geometry per build for the ways on the ground and one for those on heights of their own.
 */
import * as THREE from 'three';

import { roadRibbonFrames } from './roadRibbon';
import { getRoadFamily, getRoadStyle, PIER_KIND, ROAD_LANES, roadMarkingLines } from './roadStyle';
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
  profile: { liftAt(along: number): number; heightAt(along: number, across: number, x: number, z: number): number } | null;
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
  /** Optional transverse stop lines to paint on ground approaches. */
  stopLines?: readonly StopLine[];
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
}

/** Metres between two tests of whether a line is covered: a kerb line's width, so a road
 * joining between two of them is not missed, and how close a line stops to what covers it. */
const SAMPLE_STEP = 2;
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
 * road; this much further apart than their half-widths, there is a verge between them and
 * each keeps its own edge lines. */
const MEDIAN_MIN_SEPARATION = 1;
const MEDIAN_MAX_GAP = 1.5;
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

interface Segment {
  way: number;
  ax: number;
  az: number;
  dx: number;
  dz: number;
  length: number;
  /** Distance along its way at its start. */
  from: number;
  halfWidth: number;
}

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
  const segments: Segment[] = [];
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
    if (!context.stopLines?.length) return { ground: null, raised: null, tunnel: null };
    const ground = new StripBuffer();
    emitStopLines(ground, context.stopLines, context.surfaceAt);
    return { ground: ground.geometry(), raised: null, tunnel: null };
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

  const lengths = ways.map(() => 0);
  for (const { way, from, length } of segments) lengths[way] = Math.max(lengths[way], from + length);
  /** Whether `a` is the main road of two that merge: the wider, or the one that goes on for
   * longer, as mergeLevels.ts has it. */
  const leads = (a: number, b: number): boolean => {
    const more = ways[a].road.width - ways[b].road.width || lengths[a] - lengths[b];
    return Math.abs(more) > 1e-6 ? more > 0 : ways[a].road.id < ways[b].road.id;
  };
  /** What of the ways other than `self`, running (dirX, dirZ) here, covers (x, z), at `lift` over the ground. Within a
   * segment's own length, not round its ends: the way a road carries on into past its last
   * point does not cover the end of it. */
  const covered = (self: number, x: number, z: number, lift: number, dirX: number, dirZ: number): Cover => {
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
      const other = ways[segment.way].profile;
      if (Math.abs((other ? other.liftAt(segment.from + along) : 0) - lift) > SAME_LEVEL) continue;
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
  let painted = 0;
  for (let way = 0; way < ways.length; way += 1) {
    if (painted >= SAMPLES_PER_YIELD) { painted = 0; yield; }
    const { road, profile, taper } = ways[way];
    if (!takesMarkings(road, context.drivableTunnels)) continue;
    const lines = roadMarkingLines(getRoadStyle(road.kind).markings, road.width, road.oneway ? ROAD_LANES.oneWay : ROAD_LANES.style);
    if (lines.length === 0) continue;
    const { markings } = getRoadStyle(road.kind);
    const half = road.width / 2;
    const frames = roadRibbonFrames(road.points as LocalPoint[], road.width);
    // Where the way is sampled: its own points, and between two of them every SAMPLE_STEP.
    const alongs: number[] = [];
    const xs: number[] = [];
    const zs: number[] = [];
    // The across direction at each sample, a half-width long, as the ribbon's own miter.
    const ox: number[] = [];
    const oz: number[] = [];
    let walked = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
      for (let step = 0; step < steps; step += 1) {
        const t = step / steps;
        alongs.push(walked + length * t);
        xs.push(a.x + (b.x - a.x) * t);
        zs.push(a.z + (b.z - a.z) * t);
        ox.push(frames[index].offsetX + (frames[index + 1].offsetX - frames[index].offsetX) * t);
        oz.push(frames[index].offsetZ + (frames[index + 1].offsetZ - frames[index].offsetZ) * t);
      }
      walked += length;
    }
    const last = road.points.length - 1;
    alongs.push(walked);
    xs.push(road.points[last].x);
    zs.push(road.points[last].z);
    ox.push(frames[last].offsetX);
    oz.push(frames[last].offsetZ);
    painted += alongs.length * (lines.length + 1);

    const inTube = road.structure === 'tunnel' && context.drivableTunnels?.has(road.id) === true;
    const into = profile ? (inTube ? tunnel : raised) : ground;
    const heightAt = (sample: number, across: number, x: number, z: number) => (profile
      ? profile.heightAt(alongs[sample], across, x, z)
      : context.surfaceAt(x, z)) + PAINT_LIFT;
    for (const line of lines) {
      const across = line.offset / half;
      const edge = Math.abs(line.offset) > half - markings.edgeInset - 1e-6 && markings.edgeInset > 0;
      // An edge line is asked about a step outside its kerb; any other where it lies.
      const probe = edge ? (half + EDGE_PROBE) / half * Math.sign(line.offset) : across;
      /** How much further out an edge line lies `along`, as a share of the half-width. */
      const outAt = (along: number) => (edge && taper ? taperExtra(taper, half, walked, along) / half * Math.sign(line.offset) : 0);
      const covers: Cover[] = [];
      for (let sample = 0; sample < alongs.length; sample += 1) {
        // Its direction, square to the offset, which is to the left of it.
        const unit = Math.hypot(ox[sample], oz[sample]) || 1;
        const from = Math.max(0, sample - 1);
        const to = Math.min(alongs.length - 1, sample + 1);
        const out = outAt(alongs[sample]);
        const sign = (xs[to] - xs[from]) * oz[sample] - (zs[to] - zs[from]) * ox[sample] >= 0 ? 1 : -1;
        covers.push(covered(way, xs[sample] + ox[sample] * (probe + out), zs[sample] + oz[sample] * (probe + out), profile ? profile.liftAt(alongs[sample]) : 0,
          (sign * oz[sample]) / unit, (-sign * ox[sample]) / unit));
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
            for (let at = Math.floor(alongs[start] / period) * period; at < alongs[end]; at += period) {
              const from = Math.max(at, alongs[start]);
              const to = Math.min(at + dash, alongs[end]);
              if (to - from > 0.3) strip(from, to);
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
    const style = getRoadStyle(road.kind);
    if (roadMarkingLines(style.markings, road.width, ROAD_LANES.oneWay).length === 0) continue;
    const half = road.width / 2;
    const frames = roadRibbonFrames(road.points as LocalPoint[], road.width);
    const inTube = road.structure === 'tunnel' && context.drivableTunnels?.has(road.id) === true;
    const into = profile ? (inTube ? tunnel : raised) : ground;
    /** Each sample's median point and the unit across there, or null with no partner. */
    const middles: Array<{ x: number; z: number; y: number; ax: number; az: number } | null> = [];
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
              const on = px * segment.dx + pz * segment.dz;
              if (on < 0 || on > segment.length) continue;
              const distance = Math.abs(px * segment.dz - pz * segment.dx);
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
          into.begin();
          for (let at = start; at <= end; at += 1) {
            const middle = middles[at];
            if (!middle) continue;
            into.pair(middle.x + middle.ax * offset, middle.y, middle.z + middle.az * offset, middle.ax, middle.az, MEDIAN_LINE_HALF_WIDTH);
          }
        }
      }
      start = -1;
    }
  }

  if (context.stopLines?.length) {
    emitStopLines(ground, context.stopLines, context.surfaceAt);
  }
  return { ground: ground.geometry(), raised: raised.geometry(), tunnel: tunnel.geometry() };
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
  private readonly indices: number[] = [];
  private stripStart = 0;

  /** Starts a strip: the pairs put after this are joined to each other, not to the last. */
  begin(): void {
    this.stripStart = this.positions.length / 3;
  }

  /** A pair of vertices either side of (x, y, z) along the unit direction (`sideX`,
   * `sideZ`), for a line `halfLine` either side of it. The strip is STRIP_MARGIN wider
   * than the line each side: the shader paints the line's share of each pixel within it. */
  pair(x: number, y: number, z: number, sideX: number, sideZ: number, halfLine: number): void {
    const at = this.positions.length / 3;
    const half = halfLine + STRIP_MARGIN;
    this.positions.push(x + sideX * half, y, z + sideZ * half, x - sideX * half, y, z - sideZ * half);
    this.across.push(1, -1);
    this.halfLines.push(halfLine, halfLine);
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
      // coverage (roadStyle.ts's uPaintLine); opaque along its whole length.
      uvs[index * 3] = this.halfLines[index];
      uvs[index * 3 + 1] = this.across[index];
      uvs[index * 3 + 2] = 1;
      // The strip's own half-width, which the across coordinate is a fraction of.
      sides[index * 3 + 1] = this.halfLines[index] + STRIP_MARGIN;
      paint[index * 3] = 1;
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
