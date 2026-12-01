/**
 * Which side of the road traffic keeps to, read off the map.
 *
 * The tiles carry no country, and the world is played anywhere, so the side is read from
 * the roads themselves: a dual carriageway is two one-way ways side by side, running
 * opposite ways, and the oncoming carriageway lies to the left of the traffic where it
 * keeps right, and to its right where it keeps left. On the shipped tiles over 99% of such
 * pairs say right (busRouting.ts measured it for its one-way cost); London, Tokyo and
 * Sydney say left as plainly.
 */
import type { LocalPoint, WorldRoad } from '@/world/types';

export type DrivingSide = 'right' | 'left';

/** The ways a dual carriageway is made of: through roads, not a one-way back street. */
const CARRIAGEWAY_KINDS = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
/** How far apart two carriageways of one road can be, centreline to centreline, metres: a
 * motorway's with a planted median. */
const PAIR_REACH = 40;
/** And how close: two ways nearer than this are one road drawn twice, not two. */
const PAIR_MIN = 3;
/** How nearly opposite two carriageways run to be a pair: within about 30 degrees. */
const OPPOSED = -0.85;
/** A vote is taken every this far along a carriageway, metres. */
const SAMPLE_STEP = 30;
/** Fewest votes a side is decided on: a place with fewer dual carriageways says nothing. */
const MIN_VOTES = 8;
/** The share of the votes a side must have: a border, or a mapping slip, is not a side. */
const MAJORITY = 0.75;
const CELL = 64;

interface Segment {
  road: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Direction of travel along it, unit. */
  dx: number;
  dz: number;
}

/** The way a one-way road's traffic runs, as points in travel order. */
function travelPoints(road: WorldRoad): readonly LocalPoint[] {
  return road.oneway === -1 ? road.points.slice().reverse() : road.points;
}

/**
 * The side traffic keeps to on these roads, or null where they say too little to tell
 * (no dual carriageways, or a split vote). Pure, and cached per road set: every build of a
 * snapshot asks of the same array.
 */
export function inferDrivingSide(roads: readonly WorldRoad[]): DrivingSide | null {
  const job = inferDrivingSideJob(roads);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `inferDrivingSide` in slices: a city centre's carriageways took 25 ms in one go. */
export function* inferDrivingSideJob(roads: readonly WorldRoad[]): Generator<void, DrivingSide | null, void> {
  const known = cache.get(roads);
  if (known !== undefined) return known;
  const side = yield* voteJob(roads);
  cache.set(roads, side);
  return side;
}

const cache = new WeakMap<readonly WorldRoad[], DrivingSide | null>();
/** Carriageway segments voted on between yields. */
const SEGMENTS_PER_YIELD = 400;
/** Votes after which one this lopsided settles it: a city centre has thousands, all but a
 * handful one way. */
const SETTLED_VOTES = 200;
const SETTLED_MAJORITY = 0.9;

function* voteJob(roads: readonly WorldRoad[]): Generator<void, DrivingSide | null, void> {
  const segments: Segment[] = [];
  roads.forEach((road, index) => {
    if (road.oneway === undefined || !CARRIAGEWAY_KINDS.has(road.kind)) return;
    const points = travelPoints(road);
    for (let at = 1; at < points.length; at += 1) {
      const a = points[at - 1];
      const b = points[at];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (!(length > 0.5)) continue;
      segments.push({ road: index, ax: a.x, az: a.z, bx: b.x, bz: b.z, dx: (b.x - a.x) / length, dz: (b.z - a.z) / length });
    }
  });
  if (segments.length < 2) return null;

  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const s of segments) {
    minX = Math.min(minX, s.ax, s.bx);
    maxX = Math.max(maxX, s.ax, s.bx);
    minZ = Math.min(minZ, s.az, s.bz);
    maxZ = Math.max(maxZ, s.az, s.bz);
  }
  // Keyed by the flat row * columns + column integer, every query range-checked first.
  const columns = Math.floor((maxX - minX) / CELL) + 1;
  const rows = Math.floor((maxZ - minZ) / CELL) + 1;
  const cells = new Map<number, number[]>();
  segments.forEach((s, index) => {
    const c0 = Math.floor((Math.min(s.ax, s.bx) - minX) / CELL);
    const c1 = Math.floor((Math.max(s.ax, s.bx) - minX) / CELL);
    const r0 = Math.floor((Math.min(s.az, s.bz) - minZ) / CELL);
    const r1 = Math.floor((Math.max(s.az, s.bz) - minZ) / CELL);
    for (let r = r0; r <= r1; r += 1) {
      for (let c = c0; c <= c1; c += 1) {
        const key = r * columns + c;
        const cell = cells.get(key);
        if (cell) cell.push(index);
        else cells.set(key, [index]);
      }
    }
  });

  yield;
  let right = 0;
  let left = 0;
  let done = 0;
  for (const s of segments) {
    done += 1;
    if (done % SEGMENTS_PER_YIELD === 0) {
      const votes = right + left;
      if (votes >= SETTLED_VOTES && Math.max(right, left) >= votes * SETTLED_MAJORITY) break;
      yield;
    }
    const length = Math.hypot(s.bx - s.ax, s.bz - s.az);
    for (let along = SAMPLE_STEP / 2; along < length; along += SAMPLE_STEP) {
      const px = s.ax + s.dx * along;
      const pz = s.az + s.dz * along;
      // The nearest opposed carriageway of another way within reach, and which side of the
      // traffic here it lies on.
      let best = Infinity;
      let across = 0;
      const c0 = Math.max(0, Math.floor((px - PAIR_REACH - minX) / CELL));
      const c1 = Math.min(columns - 1, Math.floor((px + PAIR_REACH - minX) / CELL));
      const r0 = Math.max(0, Math.floor((pz - PAIR_REACH - minZ) / CELL));
      const r1 = Math.min(rows - 1, Math.floor((pz + PAIR_REACH - minZ) / CELL));
      for (let r = r0; r <= r1; r += 1) {
        for (let c = c0; c <= c1; c += 1) {
          for (const index of cells.get(r * columns + c) ?? []) {
            const o = segments[index];
            if (o.road === s.road || s.dx * o.dx + s.dz * o.dz > OPPOSED) continue;
            const ox = o.bx - o.ax;
            const oz = o.bz - o.az;
            const t = Math.max(0, Math.min(1, ((px - o.ax) * ox + (pz - o.az) * oz) / (ox * ox + oz * oz)));
            const qx = o.ax + ox * t;
            const qz = o.az + oz * t;
            const distance = Math.hypot(qx - px, qz - pz);
            if (distance < PAIR_MIN || distance > PAIR_REACH || distance >= best) continue;
            best = distance;
            // The traffic's right, with x east and z south, is (-dz, dx).
            across = (qx - px) * -s.dz + (qz - pz) * s.dx;
          }
        }
      }
      if (best === Infinity) continue;
      // The oncoming carriageway on the left is right-hand traffic.
      if (across < 0) right += 1;
      else left += 1;
    }
  }
  const votes = right + left;
  if (votes < MIN_VOTES) return null;
  if (right >= votes * MAJORITY) return 'right';
  if (left >= votes * MAJORITY) return 'left';
  return null;
}
