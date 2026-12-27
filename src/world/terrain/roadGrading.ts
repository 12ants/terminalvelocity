/**
 * The ground bent to fit under its roads: a street lies level from side to side, on a
 * hillside as on a plain, and the ground is cut or filled to meet it.
 *
 * Done on the elevation grid itself, once per snapshot, before anything reads it. The ground
 * mesh, every layer draped on it (latticeDrape.ts), the road profiles' datum, the trees and
 * the physics all stand on the grid, so grading it grades all of them at once and they
 * cannot disagree about where the ground is. Grading the renderer's copy only would have left
 * the physics ground a few metres off the drawn one along every shoulder.
 *
 * Each node near a street is pulled to the street's own height at the point along it
 * nearest the node: the ground's height under the street's line, smoothed along it. A node's
 * height then depends only on how far along the street it is, and a triangle with all three
 * corners so set is a plane that tilts along the street and not across it, wherever the
 * street cuts the lattice. A street is level across its width because of that, not because
 * of a flat strip the lattice could only draw where a node happens to fall.
 *
 * How far along a street its height is smoothed goes by its class. A motorway is built on
 * long vertical curves and a residential street on whatever the block was, so a motorway
 * that took every hummock of the terrain model at a residential street's window read as a
 * road laid over a quilt. The classes are graded in turn, highest first, each reading the
 * ground the ones before it left, so a slip road or a side street runs into the main road
 * at the height the main road was given; and the ground one class has claimed the next
 * leaves alone. OSM splits a road into a way at every change of lanes or limit, and a way's
 * smoothing ends on the raw ground at its ends, so the ways of one road meeting end to end
 * are smoothed as one.
 */
import { levelUnderRects } from '@/world/landmarks/landmarkGround';
import type { LandmarkRect } from '@/world/landmarks/landmarkPlaces';
import type { LocalPoint } from '@/world/types';
import { constrainInnerSeam, ElevationSampler, type ElevationGrid, type WorldElevation } from './elevation';

/**
 * A street as grading reads it: its line, its width, and which of TIERS it is graded in
 * (0 motorways and trunk roads, 1 primary and secondary, 2 the rest). Which roads are
 * streets and which class each is comes from the road style tables (gradedStreets.ts),
 * read on the main thread: this module is what the ground worker runs, and it carries no
 * renderer code there.
 */
export interface GradingStreet {
  points: readonly LocalPoint[];
  width: number;
  tier: number;
}

/** The classes graded in turn, highest first: metres of the smoothing window either side of
 * a point, per grid cell and at least, and the most a node is moved. Long enough that a bump
 * in the model is not a bump in the road, short enough that it still climbs the hill it is
 * on; a residential street's 3 cells is what it was graded at alone. The farthest a node
 * moves is what keeps a street mapped along the top of a cliff from levelling the cliff;
 * a motorway's longer curve cuts and fills a little deeper. */
interface GradingTier {
  cells: number;
  minMeters: number;
  maxShift: number;
  /** Whether a node between two of the tier's streets takes the nearer one's height rather
   * than an even share of both: see NEAREST_POWER. */
  nearestWins: boolean;
}
const TIERS: readonly GradingTier[] = [
  // Motorways and trunk roads. The two carriageways of a divided road are one tier and lie
  // a few metres apart: an even share keeps the strip between them a plane joining both.
  { cells: 8, minMeters: 120, maxShift: 8, nearestWins: false },
  // Primary and secondary roads.
  { cells: 6, minMeters: 64, maxShift: 7, nearestWins: false },
  // Everything else graded.
  { cells: 5, minMeters: 32, maxShift: 6, nearestWins: true },
];
/** The most a node inside a street's flat band (FLAT_CELLS) is moved, whatever its tier
 * allows further out. On a 16 m or 32 m grid the node either side of a street on a steep
 * hillside can sit 10 m above or below it; a lower cap leaves the carriageway leaning across
 * its width. The tier's own limit still holds in the blend, which keeps a cliff beside a
 * street from being drawn out into a ramp. */
const FLAT_MAX_SHIFT = 12;
/** How sharply a node between two streets of a tier with `nearestWins` goes with the
 * nearer: each street's share is divided by its distance past its edge (plus
 * NEAREST_SOFTEN cells) to this power. An even share tilted both streets of a pair a block
 * apart on different levels toward each other, each across its own width, where the nodes
 * between them could have held each one level and made the slope between them a bank. */
const NEAREST_POWER = 6;
const NEAREST_SOFTEN = 0.2;
/** Times each tier is profiled and graded. Each street is smoothed along its own line, so
 * two that cross read different heights for the one junction and the nodes there split the
 * difference, leaving both tilted into it. Re-profiling on the ground the pass before left
 * lets both streets settle smoothly into the junction's compromise. */
const PASSES_PER_TIER = 3;
/** Ends of two ways within this of each other are one node, for joining a road's ways. */
const JOIN_SNAP = 0.05;
/** Two ways meeting end to end are one road only if it turns by less than this there:
 * past it the pair is a junction's corner, a slip road leaving, not one carriageway. */
const MAX_JOIN_TURN = Math.PI / 3;
/** Cells beyond a street's edge that are set to the street's height outright. A triangle
 * that touches the street has its corners up to sqrt(2) cells out, so covering just over a
 * full cell keeps the road surface and its sidewalks level across their width. */
const FLAT_CELLS = 1.1;
/** Cells over which the graded ground eases back to the natural one. */
const BLEND_CELLS = 1.6;
/** Narrowest a street is graded as. The tiles carry widths of a single lane for service
 * roads, whose shoulders and verges still want leveling. */
const MIN_WIDTH = 6;
/** Road vertices walked between yields. */
const SAMPLES_PER_SLICE = 6_000;

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/** A road as grading reads it: the line of one or more ways joined end to end, and the
 * widest of them. */
interface GradedLine {
  points: LocalPoint[];
  width: number;
}

/**
 * The roads' ways joined end to end where two of them, and only two, end at one node, and
 * carry on there without turning a corner. A loop comes back as one line, open where it
 * was entered.
 */
export function joinedLines(roads: ReadonlyArray<Pick<GradingStreet, 'points' | 'width'>>): GradedLine[] {
  const keyOf = (point: LocalPoint) => `${Math.round(point.x / JOIN_SNAP)},${Math.round(point.z / JOIN_SNAP)}`;
  const ends = new Map<string, number[]>();
  for (let road = 0; road < roads.length; road += 1) {
    const { points } = roads[road];
    for (const [end, point] of [[0, points[0]], [1, points[points.length - 1]]] as const) {
      const key = keyOf(point);
      const list = ends.get(key);
      if (list) list.push(road * 2 + end);
      else ends.set(key, [road * 2 + end]);
    }
  }
  /** The heading leaving a way's end into the way: from its first point, or back from its last. */
  const heading = (road: number, end: number) => {
    const { points } = roads[road];
    const [from, to] = end === 0 ? [points[0], points[1]] : [points[points.length - 1], points[points.length - 2]];
    return Math.atan2(to.z - from.z, to.x - from.x);
  };
  // Per way end, the other way end it is joined to, or -1.
  const partner = new Int32Array(roads.length * 2).fill(-1);
  for (const list of ends.values()) {
    if (list.length !== 2) continue;
    const [first, second] = list;
    const a = first >> 1, b = second >> 1;
    if (a === b) continue;
    // Leaving the node along one and along the other: a straight run leaves both ways at
    // half a turn apart.
    let turn = Math.abs(heading(a, first & 1) - heading(b, second & 1));
    if (turn > Math.PI) turn = 2 * Math.PI - turn;
    if (Math.PI - turn > MAX_JOIN_TURN) continue;
    partner[first] = second;
    partner[second] = first;
  }
  const used = new Uint8Array(roads.length);
  const lines: GradedLine[] = [];
  const walk = (start: number, entry: number) => {
    // From way `start`, entered at its end `entry`, along the chain to its far end.
    const points: LocalPoint[] = [];
    let width = 0;
    let road = start;
    let end = entry;
    while (road >= 0 && !used[road]) {
      used[road] = 1;
      const way = roads[road].points;
      const ordered = end === 0 ? way : [...way].reverse();
      for (let at = points.length ? 1 : 0; at < ordered.length; at += 1) points.push(ordered[at]);
      width = Math.max(width, roads[road].width);
      const next = partner[road * 2 + (1 - end)];
      if (next < 0) break;
      road = next >> 1;
      end = next & 1;
    }
    lines.push({ points, width });
  };
  // From every end that is not joined on, then whatever is left, which is loops.
  for (let road = 0; road < roads.length; road += 1) {
    if (used[road]) continue;
    if (partner[road * 2] < 0) walk(road, 0);
    else if (partner[road * 2 + 1] < 0) walk(road, 1);
  }
  for (let road = 0; road < roads.length; road += 1) if (!used[road]) walk(road, 0);
  return lines;
}

interface Resampled {
  x: Float64Array;
  z: Float64Array;
  /** The smoothed height at each sample. */
  height: Float64Array;
}

/** A polyline resampled every `step` metres, with the original grid's height under each
 * sample smoothed along the line. */
function resampleStreet(
  points: readonly LocalPoint[],
  step: number,
  ground: ElevationSampler,
  window: number,
): Resampled | null {
  let length = 0;
  for (let at = 1; at < points.length; at += 1) length += Math.hypot(points[at].x - points[at - 1].x, points[at].z - points[at - 1].z);
  if (!(length > 0)) return null;
  const count = Math.max(2, Math.ceil(length / step) + 1);
  const x = new Float64Array(count);
  const z = new Float64Array(count);
  const spacing = length / (count - 1);
  let segment = 0;
  let segmentStart = 0;
  let segmentLength = Math.hypot(points[1].x - points[0].x, points[1].z - points[0].z);
  for (let sample = 0; sample < count; sample += 1) {
    const along = sample * spacing;
    while (segment < points.length - 2 && along > segmentStart + segmentLength) {
      segmentStart += segmentLength;
      segment += 1;
      segmentLength = Math.hypot(points[segment + 1].x - points[segment].x, points[segment + 1].z - points[segment].z);
    }
    const t = segmentLength > 1e-9 ? Math.min(1, Math.max(0, (along - segmentStart) / segmentLength)) : 0;
    x[sample] = points[segment].x + (points[segment + 1].x - points[segment].x) * t;
    z[sample] = points[segment].z + (points[segment + 1].z - points[segment].z) * t;
  }
  const raw = new Float64Array(count);
  const prefix = new Float64Array(count + 1);
  for (let sample = 0; sample < count; sample += 1) {
    raw[sample] = ground.heightAt(x[sample], z[sample]);
    prefix[sample + 1] = prefix[sample] + raw[sample];
  }
  // Three passes of a box (a quadratic B-spline / near-Gaussian kernel): continuous in slope
  // with no creases at window edges, and strongly attenuates terrain bumps. Each box is
  // narrowed by sqrt(3) so the three together match the tier's smoothing window.
  const radius = Math.max(1, Math.round(window / Math.sqrt(3) / spacing));
  const once = boxed(raw, prefix, radius);
  const twicePrefix = new Float64Array(count + 1);
  for (let sample = 0; sample < count; sample += 1) twicePrefix[sample + 1] = twicePrefix[sample] + once[sample];
  const twice = boxed(once, twicePrefix, radius);
  const thricePrefix = new Float64Array(count + 1);
  for (let sample = 0; sample < count; sample += 1) thricePrefix[sample + 1] = thricePrefix[sample] + twice[sample];
  return { x, z, height: boxed(twice, thricePrefix, radius) };
}

/** `values` averaged over `radius` either side, from their running sum `prefix`. */
function boxed(values: Float64Array, prefix: Float64Array, radius: number): Float64Array {
  const count = values.length;
  const height = new Float64Array(count);
  for (let sample = 0; sample < count; sample += 1) {
    // Shrunk to what is left at an end rather than padded, so a street ends on the ground
    // it meets and its neighbour, which reads the same ground there, agrees.
    const reach = Math.min(radius, sample, count - 1 - sample);
    height[sample] = (prefix[sample + reach + 1] - prefix[sample - reach]) / (2 * reach + 1);
  }
  return height;
}

/** A road's line resampled and smoothed, with how wide it is graded. */
interface Profile {
  street: Resampled;
  halfWidth: number;
}

/**
 * One grid's nodes graded under one tier's profiles. The heights are written into
 * `grid.heights`, which the caller owns a copy of; `original` is the grid before any tier,
 * which no node moves further from than the tier allows. `claimed` is, per node, how fully
 * a higher tier already set it, and is raised by this one's.
 */
function* gradeGridJob(
  grid: ElevationGrid,
  profiles: readonly Profile[],
  original: Float32Array,
  claimed: Float32Array,
  tier: GradingTier,
): Generator<void, number, void> {
  const { maxShift, nearestWins } = tier;
  const { columns, rows, cellSize } = grid;
  const nodes = columns * rows;
  const sumWeight = new Float32Array(nodes);
  const sumTarget = new Float64Array(nodes);
  const peakWeight = new Float32Array(nodes);
  // Per street, the nearest each node comes to it: a street that doubles back on itself
  // would otherwise weigh a node in twice.
  const stamp = new Int32Array(nodes).fill(-1);
  const nearest = new Float32Array(nodes);
  const nearestHeight = new Float64Array(nodes);
  const touched: number[] = [];
  const maxX = grid.minX + (columns - 1) * cellSize;
  const maxZ = grid.minZ + (rows - 1) * cellSize;
  let moved = 0;
  let walked = 0;

  for (let road = 0; road < profiles.length; road += 1) {
    const { street, halfWidth } = profiles[road];
    const full = halfWidth + FLAT_CELLS * cellSize;
    const fade = BLEND_CELLS * cellSize;
    const reach = full + fade;
    let minX = Infinity;
    let maxPointX = -Infinity;
    let minZ = Infinity;
    let maxPointZ = -Infinity;
    for (let at = 0; at < street.x.length; at += 1) {
      if (street.x[at] < minX) minX = street.x[at];
      if (street.x[at] > maxPointX) maxPointX = street.x[at];
      if (street.z[at] < minZ) minZ = street.z[at];
      if (street.z[at] > maxPointZ) maxPointZ = street.z[at];
    }
    if (maxPointX + reach < grid.minX || minX - reach > maxX || maxPointZ + reach < grid.minZ || minZ - reach > maxZ) continue;
    walked += street.x.length;
    if (walked >= SAMPLES_PER_SLICE) {
      walked = 0;
      yield;
    }
    touched.length = 0;
    // The profile is sampled at half the finest grid's cell; a coarser grid walks it about a
    // cell at a time. Each step visits every node in reach of it, so at the fine step a node
    // of the 16 m grid was measured some fifteen times over per street for the one answer.
    const last = street.x.length - 1;
    const spacing = Math.hypot(street.x[1] - street.x[0], street.z[1] - street.z[0]);
    const stride = spacing > 0 ? Math.max(1, Math.floor(cellSize / spacing)) : 1;
    for (let sample = 0; sample < last; sample += stride) {
      const next = Math.min(last, sample + stride);
      const ax = street.x[sample];
      const az = street.z[sample];
      const bx = street.x[next];
      const bz = street.z[next];
      const dx = bx - ax;
      const dz = bz - az;
      const lengthSquared = dx * dx + dz * dz;
      const column0 = Math.max(0, Math.ceil((Math.min(ax, bx) - reach - grid.minX) / cellSize));
      const column1 = Math.min(columns - 1, Math.floor((Math.max(ax, bx) + reach - grid.minX) / cellSize));
      const row0 = Math.max(0, Math.ceil((Math.min(az, bz) - reach - grid.minZ) / cellSize));
      const row1 = Math.min(rows - 1, Math.floor((Math.max(az, bz) + reach - grid.minZ) / cellSize));
      for (let row = row0; row <= row1; row += 1) {
        const nodeZ = grid.minZ + row * cellSize;
        for (let column = column0; column <= column1; column += 1) {
          const nodeX = grid.minX + column * cellSize;
          const t = lengthSquared > 1e-12
            ? Math.min(1, Math.max(0, ((nodeX - ax) * dx + (nodeZ - az) * dz) / lengthSquared))
            : 0;
          const distance = Math.hypot(nodeX - (ax + dx * t), nodeZ - (az + dz * t));
          if (distance >= reach) continue;
          const node = row * columns + column;
          const along = sample + (next - sample) * t;
          const below = Math.min(last - 1, Math.floor(along));
          const target = street.height[below] + (street.height[below + 1] - street.height[below]) * (along - below);
          if (stamp[node] !== road) {
            stamp[node] = road;
            nearest[node] = distance;
            nearestHeight[node] = target;
            touched.push(node);
          } else if (distance < nearest[node]) {
            nearest[node] = distance;
            nearestHeight[node] = target;
          }
        }
      }
    }
    const soften = NEAREST_SOFTEN * cellSize;
    for (const node of touched) {
      const distance = nearest[node];
      const weight = distance <= full ? 1 : smoothstep(1 - (distance - full) / fade);
      if (!(weight > 0)) continue;
      const share = nearestWins ? weight / (Math.max(0, distance - halfWidth) + soften) ** NEAREST_POWER : weight;
      sumWeight[node] += share;
      sumTarget[node] += share * nearestHeight[node];
      if (weight > peakWeight[node]) peakWeight[node] = weight;
    }
  }

  for (let node = 0; node < nodes; node += 1) {
    if (!(sumWeight[node] > 0)) continue;
    const current = grid.heights[node];
    // What a higher tier set flat is its own: a side street's shoulder does not tilt a
    // motorway's. Its blend is only ground eased back to nature, and a side street running
    // beside the motorway on that bank levels it under itself; claimed, it was left lying
    // across the bank.
    const shift = (sumTarget[node] / sumWeight[node] - current) * peakWeight[node] * (1 - claimed[node]);
    const flat = peakWeight[node] >= 1;
    if (flat) claimed[node] = 1;
    const limit = flat ? Math.max(maxShift, FLAT_MAX_SHIFT) : maxShift;
    const graded = original[node] + Math.max(-limit, Math.min(limit, current + shift - original[node]));
    if (Math.abs(graded - current) < 1e-4) continue;
    grid.heights[node] = graded;
    moved += 1;
  }
  return moved;
}

/** Cells between the places along a street that the settling levels it at. */
const SETTLE_SPACING = 0.25;
/** Sweeps over every street. The gain is most of it in the first few. */
const SETTLE_SWEEPS = 12;
/** How far a sweep goes toward level across a street, and toward one grade along it. */
const LEVEL_SHARE = 0.5;
const GRADE_SHARE = 0.3;
/** How far each sweep takes a node back to where the grading put it: what keeps a hill with
 * streets both up and along it a hill. Less, and the last tenth fewer leaning streets cost
 * half as much ground moved again; at 0.5 half of what is gained is lost. */
const SETTLE_RETURN = 0.15;
/** The most the settling moves a node from where it was graded, metres; FLAT_MAX_SHIFT from
 * the ground as it was still holds. */
const SETTLE_MAX_SHIFT = 5;

/**
 * The nodes under the streets moved, a little at a time, to where the triangles over them lie
 * level across every street and bend least along it. Once a snapshot, in the ground worker,
 * about a tenth of a second: nothing is drawn or asked that was not before.
 *
 * The tiers above set each node to the height of the street nearest it. Right for a street by
 * itself; but on cells of 64 m every node is near three or four, and a street runs over
 * triangles whose corners were set by others, leaning up to one in four across its width and
 * breaking its grade at every edge it crossed. What a wheel feels is the triangles, so here
 * they are what is asked: at places along each street, how far the ground tilts across it and
 * how much its grade changes, each a sum over the few nodes there, and those nodes moved the
 * least that lessens it (a Kaczmarz sweep over a sparse least-squares problem).
 */
function* settleGridJob(
  grid: ElevationGrid,
  original: Float32Array,
  lines: readonly GradedLine[],
  pads: readonly Uint32Array[],
): Generator<void, number, void> {
  const { columns, rows, cellSize, heights } = grid;
  // Each constraint is up to nine nodes with a share each, flat in two arrays.
  const starts: number[] = [];
  const nodeOf: number[] = [];
  const shareOf: number[] = [];
  const scale: number[] = [];
  const row = new Map<number, number>();
  const add = (x: number, z: number, by: number) => {
    const u = (x - grid.minX) / cellSize;
    const v = (z - grid.minZ) / cellSize;
    const column = Math.floor(u);
    const line = Math.floor(v);
    if (column < 0 || line < 0 || column >= columns - 1 || line >= rows - 1) return false;
    const fx = u - column;
    const fz = v - line;
    const at = line * columns + column;
    // The sampler's own split of the cell (ElevationSampler.heightAt).
    const share = (node: number, part: number) => { if (part !== 0) row.set(node, (row.get(node) ?? 0) + part * by); };
    share(at, 1 - Math.max(fx, fz));
    if (fx >= fz) share(at + 1, fx - fz);
    else share(at + columns, fz - fx);
    share(at + columns + 1, Math.min(fx, fz));
    return true;
  };
  const push = (share: number) => {
    let squares = 0;
    for (const part of row.values()) squares += part * part;
    if (squares < 1e-10) return;
    starts.push(nodeOf.length);
    for (const [node, part] of row) {
      nodeOf.push(node);
      shareOf.push(part);
    }
    scale.push(share / squares);
  };
  const spacing = SETTLE_SPACING * cellSize;
  const reach = cellSize / 4;
  let walked = 0;
  for (const line of lines) {
    const { points } = line;
    let left = spacing / 2;
    for (let index = 1; index < points.length; index += 1) {
      const a = points[index - 1];
      const b = points[index];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(length > 0)) continue;
      const dx = (b.x - a.x) / length;
      const dz = (b.z - a.z) / length;
      for (; left <= length; left += spacing) {
        const x = a.x + dx * left;
        const z = a.z + dz * left;
        const half = line.width / 2;
        row.clear();
        if (add(x - dz * half, z + dx * half, 1 / (2 * half)) && add(x + dz * half, z - dx * half, -1 / (2 * half))) push(LEVEL_SHARE);
        row.clear();
        if (add(x + dx * reach, z + dz * reach, 1 / reach) && add(x - dx * reach, z - dz * reach, 1 / reach) && add(x, z, -2 / reach)) push(GRADE_SHARE);
      }
      left -= length;
    }
    walked += points.length;
    if (walked >= SAMPLES_PER_SLICE) {
      walked = 0;
      yield;
    }
  }
  if (!starts.length) return 0;
  starts.push(nodeOf.length);
  const nodes = Int32Array.from(nodeOf);
  const shares = Float64Array.from(shareOf);
  const settled = Float64Array.from(heights);
  const touched = [...new Set(nodeOf)];
  for (let sweep = 0; sweep < SETTLE_SWEEPS; sweep += 1) {
    // The lowest class first, so where two disagree the higher road has the last word.
    for (let at = scale.length - 1; at >= 0; at -= 1) {
      let off = 0;
      for (let part = starts[at]; part < starts[at + 1]; part += 1) off += settled[nodes[part]] * shares[part];
      off *= scale[at];
      for (let part = starts[at]; part < starts[at + 1]; part += 1) settled[nodes[part]] -= off * shares[part];
    }
    for (const node of touched) {
      const graded = heights[node];
      const back = settled[node] + (graded - settled[node]) * SETTLE_RETURN;
      const near = graded + Math.max(-SETTLE_MAX_SHIFT, Math.min(SETTLE_MAX_SHIFT, back - graded));
      settled[node] = original[node] + Math.max(-FLAT_MAX_SHIFT, Math.min(FLAT_MAX_SHIFT, near - original[node]));
    }
    // Last, so the ground under a landmark ends the sweep level, at whatever height the
    // streets round it have pulled it to. Held at one height instead, it left the streets
    // beside it to take up the whole of the difference, and twice as many of them leaned.
    for (let round = 0; round < PAD_ROUNDS; round += 1) {
      for (const pad of pads) {
        let sum = 0;
        for (const node of pad) sum += settled[node];
        for (const node of pad) settled[node] = sum / pad.length;
      }
    }
    yield;
  }
  for (const node of touched) heights[node] = settled[node];
  for (const pad of pads) for (const node of pad) heights[node] = settled[node];
  return touched.length;
}

/** Rounds a sweep makes of the landmarks: those near each other share nodes on a coarse grid,
 * and levelling one tips the next. */
const PAD_ROUNDS = 4;

const withHeights = (grid: ElevationGrid): ElevationGrid => ({ ...grid, heights: grid.heights.slice() });

/**
 * The elevation with the ground bent to fit under `streets` and level under `landmarks`, or the
 * very same object when none of either reaches it. Each tier's streets are profiled on the ground the tiers before
 * left, and graded into both grid tiers; then the inner one's seam is put back on the
 * outer's edges so the two stay watertight.
 */
export function* gradeElevationUnderStreetsJob(
  elevation: WorldElevation,
  streets: readonly GradingStreet[],
  landmarks: readonly LandmarkRect[] = [],
): Generator<void, WorldElevation, void> {
  if (streets.length === 0 && landmarks.length === 0) return elevation;
  const outer = withHeights(elevation);
  const inner = elevation.inner ? withHeights(elevation.inner) : undefined;
  const grids = inner ? [outer, inner] : [outer];
  const originals = grids.map((grid) => grid.heights.slice());
  const claims = grids.map((grid) => new Float32Array(grid.heights.length));
  // Read through the grids being graded: each tier's profiles are all taken before it
  // writes, so a tier reads what the ones before it left.
  const ground = new ElevationSampler(inner ? { ...outer, inner } : outer, 1);
  const finest = Math.min(...grids.map((grid) => grid.cellSize));
  const step = Math.max(1, finest / 2);
  let moved = 0;
  for (let tier = 0; tier < TIERS.length; tier += 1) {
    const members = streets.filter((street) => street.tier === tier);
    if (!members.length) continue;
    const window = Math.max(TIERS[tier].minMeters, TIERS[tier].cells * outer.cellSize);
    const lines = joinedLines(members);
    // Each pass grades from where the tier found the ground, reading its profiles off what
    // the pass before left.
    const before = grids.map((grid) => grid.heights.slice());
    const claimsBefore = claims.map((claim) => claim.slice());
    let reading = ground;
    for (let pass = 0; pass < PASSES_PER_TIER; pass += 1) {
      if (pass > 0) {
        // The grids are graded in place and the profiles read through them, so the ground
        // the last pass left is held still while this one's profiles are taken.
        const left = grids.map((grid) => ({ ...grid, heights: grid.heights.slice() }));
        reading = new ElevationSampler(left.length > 1 ? { ...left[0], inner: left[1] } : left[0], 1);
        for (let at = 0; at < grids.length; at += 1) {
          grids[at].heights.set(before[at]);
          claims[at].set(claimsBefore[at]);
        }
      }
      const profiles: Profile[] = [];
      let sampled = 0;
      for (const line of lines) {
        if (line.points.length < 2) continue;
        const street = resampleStreet(line.points, step, reading, window);
        if (!street) continue;
        profiles.push({ street, halfWidth: Math.max(MIN_WIDTH, line.width) / 2 });
        sampled += street.x.length;
        if (sampled >= SAMPLES_PER_SLICE) {
          sampled = 0;
          yield;
        }
      }
      for (let at = 0; at < grids.length; at += 1) {
        moved += yield* gradeGridJob(grids[at], profiles, originals[at], claims[at], TIERS[tier]);
      }
    }
  }
  // Highest class first, as the settling expects them.
  const lines = TIERS.flatMap((_, tier) => joinedLines(streets.filter((street) => street.tier === tier)));
  const long = lines.filter(({ points }) => points.length > 1);
  const left = new ElevationSampler(inner ? { ...withHeights(outer), inner: withHeights(inner) } : withHeights(outer), 1);
  for (let at = 0; at < grids.length; at += 1) {
    const pads = levelUnderRects(grids[at], landmarks, (x, z) => left.heightAt(x, z));
    moved += pads.length + (yield* settleGridJob(grids[at], originals[at], long, pads));
  }
  if (!moved) return elevation;
  if (inner) constrainInnerSeam(outer, inner);
  return inner ? { ...outer, inner } : outer;
}
