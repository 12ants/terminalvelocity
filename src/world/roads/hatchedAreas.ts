/**
 * The hatched areas where two carriageways going the same way merge or part: chevrons over
 * the wedge of asphalt between them, their points toward the traffic that comes.
 *
 * The surface closes a narrow gap between two carriageways (roadSurface.ts, bridgeDecks.ts),
 * as a real road does ahead of a nose. Left bare, that wedge read as a lane that ran out
 * between two edge lines, or into the end of a parapet. The rule, on the ground and on a
 * deck alike:
 *
 *     what is asphalt between two edge lines that run on together, and belongs to neither
 *     road, is hatched.
 *
 * Planned from the road on the left of the two, so each wedge is hatched once.
 */
import { getRoadFamily, roadMarkingsOf } from './roadStyle';
import { taperExtra, type WidthTaper } from './widthTapers';
import type { LocalPoint, WorldRoad } from '@/world/types';

/** One straight piece of a way, as the paint looks them up. */
export interface PaintSegment {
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

interface HatchWay {
  road: WorldRoad;
  taper?: WidthTaper;
}

export interface HatchContext {
  /** The segments of any way within `reach` of (x, z), and maybe some further off. */
  near(x: number, z: number, reach: number): Iterable<PaintSegment>;
  /** Whether two ways are one surface, by height, at these distances along them. */
  sameLevel(way: number, along: number, other: number, otherAlong: number): boolean;
  /** Whether (x, z), beside `way` at `along`, is asphalt that no way of its own covers. */
  bare(way: number, along: number, x: number, z: number): boolean;
}

/** A point of a chevron, and how far along `way` it lies. */
export interface ChevronPoint extends LocalPoint { along: number }

/** One chevron: from one edge line up to its point and back to the other. It is painted
 * twice CHEVRON_HALF_LENGTH long in the direction of travel (`dirX`, `dirZ`). */
export interface Chevron {
  way: number;
  points: [ChevronPoint, ChevronPoint, ChevronPoint];
  dirX: number;
  dirZ: number;
}

/** At least this parallel, two one-way roads merge or part (25 degrees). */
const MERGING = 0.9;
/** The widest gap between two kerbs that may be asphalt: what the surface closes. */
const MAX_GAP = 5;
/** Narrower than this between the edge lines, a chevron is a blot between two lines. */
const MIN_WIDTH = 1.1;
/** Metres between two samples of the wedge, and between two chevrons. */
const SAMPLE_STEP = 2;
const CHEVRON_PITCH = 5;
/** A chevron's paint measured along the road, half of it. */
export const CHEVRON_HALF_LENGTH = 0.42;
/** One chevron on its own is a stray arrow, not an area. */
const MIN_CHEVRONS = 2;
const SAMPLES_PER_YIELD = 200;

interface Sample {
  /** Metres in the direction of travel. */
  travelled: number;
  along: number;
  other: number;
  /** On this road's edge line, and on the other's. */
  ownX: number;
  ownZ: number;
  otherX: number;
  otherZ: number;
  dirX: number;
  dirZ: number;
}

const edgeInset = (road: WorldRoad) => (road.points.length > 1 && getRoadFamily(road.kind) !== 'path' ? roadMarkingsOf(road.kind).edgeInset : 0);

export function* hatchedAreasJob(ways: readonly HatchWay[], lengths: readonly number[], context: HatchContext): Generator<void, Chevron[], void> {
  const chevrons: Chevron[] = [];
  let sampled = 0;
  for (let way = 0; way < ways.length; way += 1) {
    const { road, taper } = ways[way];
    if (!road.oneway || road.structure === 'tunnel') continue;
    const inset = edgeInset(road);
    if (inset <= 0) continue;
    const half = road.width / 2;
    const samples: Array<Sample | null> = [];
    let walked = 0;
    for (let index = 0; index < road.points.length - 1; index += 1) {
      const a = road.points[index];
      const b = road.points[index + 1];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const dirX = ((b.x - a.x) / length) * road.oneway;
      const dirZ = ((b.z - a.z) / length) * road.oneway;
      const steps = Math.max(1, Math.ceil(length / SAMPLE_STEP));
      for (let step = 0; step < steps; step += 1) {
        if (++sampled % SAMPLES_PER_YIELD === 0) yield;
        const t = (step + 0.5) / steps;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const along = walked + length * t;
        const edge = half + taperExtra(taper, half, lengths[way], along);
        let found: Sample | null = null;
        let least = MAX_GAP;
        for (const segment of context.near(x, z, half + MAX_GAP)) {
          if (segment.way === way) continue;
          const other = ways[segment.way];
          if (!other.road.oneway || other.road.structure === 'tunnel') continue;
          if ((segment.dx * dirX + segment.dz * dirZ) * other.road.oneway < MERGING) continue;
          const on = (x - segment.ax) * segment.dx + (z - segment.az) * segment.dz;
          if (on < 0 || on > segment.length) continue;
          const fromX = segment.ax + segment.dx * on - x;
          const fromZ = segment.az + segment.dz * on - z;
          // To the right of the way the traffic goes.
          const away = fromZ * dirX - fromX * dirZ;
          const theirs = segment.halfWidth + taperExtra(other.taper, segment.halfWidth, lengths[segment.way], segment.from + on);
          const gap = away - edge - theirs;
          if (gap <= 0 || gap >= least) continue;
          const otherInset = edgeInset(other.road);
          if (otherInset <= 0 || !context.sameLevel(way, along, segment.way, segment.from + on)) continue;
          least = gap;
          const reach = edge - inset;
          const back = (theirs - otherInset) / away;
          found = {
            travelled: 0, along, other: segment.way, dirX, dirZ,
            ownX: x - dirZ * reach, ownZ: z + dirX * reach,
            otherX: x + fromX * (1 - back), otherZ: z + fromZ * (1 - back),
          };
        }
        if (found) {
          const { ownX, ownZ, otherX, otherZ } = found;
          // Clear of both kerbs: the surface's outline is rounded where a gap opens.
          const inside = inset / (least + 2 * inset);
          const bare = [inside + 0.1, 0.5, 0.9 - inside].every((share) => (
            context.bare(way, along, ownX + (otherX - ownX) * share, ownZ + (otherZ - ownZ) * share)));
          if (!bare) found = null;
        }
        samples.push(found);
      }
      walked += length;
    }
    if (road.oneway < 0) samples.reverse();
    for (const sample of samples) if (sample) sample.travelled = road.oneway > 0 ? sample.along : walked - sample.along;
    for (let start = 0; start < samples.length;) {
      const first = samples[start];
      let end = start;
      if (!first) { start += 1; continue; }
      while (end + 1 < samples.length && samples[end + 1]?.other === first.other) end += 1;
      const area = chevronsOf(way, samples.slice(start, end + 1) as Sample[]);
      if (area.length >= MIN_CHEVRONS) chevrons.push(...area);
      start = end + 1;
    }
  }
  return chevrons;
}

function chevronsOf(way: number, area: readonly Sample[]): Chevron[] {
  const chevrons: Chevron[] = [];
  const last = area[area.length - 1].travelled;
  /** The two lines at a distance travelled, and how far apart they are. */
  const linesAt = (travelled: number) => {
    let index = 1;
    while (index < area.length - 1 && area[index].travelled < travelled) index += 1;
    const a = area[index - 1];
    const b = area[index];
    const t = (travelled - a.travelled) / (b.travelled - a.travelled);
    const mix = (key: 'ownX' | 'ownZ' | 'otherX' | 'otherZ' | 'along') => a[key] + (b[key] - a[key]) * t;
    const lines = { ownX: mix('ownX'), ownZ: mix('ownZ'), otherX: mix('otherX'), otherZ: mix('otherZ'), along: mix('along'), dirX: a.dirX, dirZ: a.dirZ };
    return { ...lines, width: Math.hypot(lines.otherX - lines.ownX, lines.otherZ - lines.ownZ) };
  };
  if (area.length < 2) return chevrons;
  // Counted along the way itself, so an area does not shift with where it is found to begin.
  for (let at = Math.ceil(area[0].travelled / CHEVRON_PITCH) * CHEVRON_PITCH; at < last; at += CHEVRON_PITCH) {
    const tip = linesAt(at);
    if (tip.width < MIN_WIDTH) continue;
    // At 45 degrees, half the width back.
    const foot = at + tip.width / 2;
    if (foot > last) break;
    const feet = linesAt(foot);
    chevrons.push({
      way, dirX: tip.dirX, dirZ: tip.dirZ,
      points: [
        { x: feet.ownX, z: feet.ownZ, along: feet.along },
        { x: (tip.ownX + tip.otherX) / 2, z: (tip.ownZ + tip.otherZ) / 2, along: tip.along },
        { x: feet.otherX, z: feet.otherZ, along: feet.along },
      ],
    });
  }
  return chevrons;
}
