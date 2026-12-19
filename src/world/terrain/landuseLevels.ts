/**
 * Where each landuse polygon stands in the order landuse is drawn over itself: its level,
 * one more than the highest level of any larger polygon it overlaps, so a park inside a
 * residential blanket is drawn over it, a playground inside the park over that, and two
 * polygons that are never on the same ground can share a level.
 *
 * Landuse lies flush with the ground (terrain.ts), and what keeps one polygon over another
 * is a depth pull by its level (render/depthBias.ts, withLanduseDepthOrder). That pull used
 * to come from the log of the area alone, spread over the whole range of sizes from a
 * flowerbed to a forest; two overlapping polygons within a third of each other's size (a
 * pitch mapped twice, a grass polygon drawn along a park's own outline) were then under a
 * depth unit apart, and flickered for every pixel they shared. In Nacka that was one
 * overlapping pair in eight. A level is a whole step of the pull, whatever the two sizes.
 *
 * Pure, and per snapshot: the same parks give the same levels.
 */
import { pointInRing } from '@/world/geo';
import { polygonArea } from '@/world/orientedRect';
import { boundsOfPoints, boundsOverlap, createSpatialGridJob, type Bounds } from '@/world/spatialGrid';
import type { LocalPoint, WorldArea } from '@/world/types';

/** The highest level. Past it, polygons stacked deeper share the top level, which only a
 * pile of more than this many overlapping polygons on one spot reaches; the area order
 * within a level (landuseOrder) still separates those by a little. */
export const LANDUSE_MAX_LEVEL = 7;

/** Points of a ring tried inside another, at most: the middles of its edges, evenly picked,
 * each stepped INSET metres into the polygon. Enough that two polygons that overlap by
 * more than a sliver are found to, without walking every vertex of a forest against every
 * other. Stepped in, because the map draws neighbouring polygons along one shared edge,
 * and a point on that edge is as likely inside the neighbour as not: counted as overlaps,
 * a row of fields climbed a level each and ran out of levels for the polygons that do.
 * Five centimetres is clear of that rounding and still inside the slivers two neighbours
 * mapped along their own ways overlap in, 10-25 cm wide: stepped in half a metre, those
 * were missed, left on one level, and flickered along the border (66 pairs in Nacka, 7
 * since), while levels in Sergels Torg still top out at 6. */
const SAMPLES_PER_RING = 48;
const INSET = 0.05;
/** Ring points walked between two yields: a test is up to SAMPLES_PER_RING walks of the
 * other ring, and a residential blanket's ring is thousands of points. About a fifth of a
 * millisecond. */
const POINTS_PER_YIELD = 200_000;

interface Entry {
  area: WorldArea;
  ring: LocalPoint[];
  bounds: Bounds;
  size: number;
  samples: LocalPoint[];
}

/** Twice the ring's area, signed: positive for a ring that turns from +x toward +z, whose
 * inside is then to the left of each edge, (-dz, dx). polygonArea is the magnitude only. */
function windingOf(ring: readonly LocalPoint[]): number {
  let sum = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum;
}

function samplesOf(ring: readonly LocalPoint[]): LocalPoint[] {
  const inward = windingOf(ring) >= 0 ? 1 : -1;
  const count = Math.min(ring.length, SAMPLES_PER_RING);
  const samples: LocalPoint[] = [];
  for (let index = 0; index < count; index += 1) {
    const at = Math.floor((index * ring.length) / count);
    const a = ring[at];
    const b = ring[(at + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    if (length < INSET * 2) continue;
    const step = (inward * INSET) / length;
    samples.push({ x: (a.x + b.x) / 2 - dz * step, z: (a.z + b.z) / 2 + dx * step });
  }
  return samples;
}

/** Whether two polygons share ground, as far as their samples can tell. Separate halves
 * so the caller can count the work of each. */
function sampleInside(from: Entry, ring: LocalPoint[]): boolean {
  return from.samples.some((point) => pointInRing(point, ring));
}

/** Larger first, and of one size, by id: the order levels are handed out in. */
function before(a: Entry, b: Entry): number {
  return b.size - a.size || (a.area.id < b.area.id ? -1 : a.area.id > b.area.id ? 1 : 0);
}

/** Each polygon's level, 0 for one no larger polygon overlaps. Sliced for a build job. */
export function* landuseLevelsJob(areas: readonly WorldArea[]): Generator<void, Map<WorldArea, number>, void> {
  const entries: Entry[] = [];
  for (const area of areas) {
    const ring = area.rings[0];
    if (!ring || ring.length < 3) continue;
    const bounds = boundsOfPoints(ring);
    if (!bounds) continue;
    entries.push({ area, ring, bounds, size: polygonArea(ring), samples: samplesOf(ring) });
  }
  entries.sort(before);
  const rank = new Map<Entry, number>(entries.map((entry, index) => [entry, index]));
  const grid = yield* createSpatialGridJob(entries, (entry) => entry.bounds, { cellMeters: 200 });
  const levels = new Map<WorldArea, number>();
  const levelOf = new Map<Entry, number>();
  let walked = 0;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const seen = new Set<Entry>();
    const larger: Entry[] = [];
    grid.forEachNear(entry.bounds, (other) => {
      if (seen.has(other)) return;
      seen.add(other);
      if ((rank.get(other) ?? Infinity) < index) larger.push(other);
    });
    let level = 0;
    for (const other of larger) {
      const above = (levelOf.get(other) ?? 0) + 1;
      // Already as high as this one would put it: no need to test.
      if (above <= level) continue;
      if (!boundsOverlap(entry.bounds, other.bounds)) continue;
      if (walked > POINTS_PER_YIELD) {
        walked = 0;
        yield;
      }
      walked += entry.samples.length * other.ring.length + other.samples.length * entry.ring.length;
      if (sampleInside(entry, other.ring) || sampleInside(other, entry.ring)) level = Math.min(LANDUSE_MAX_LEVEL, above);
    }
    levelOf.set(entry, level);
    levels.set(entry.area, level);
  }
  return levels;
}

/** landuseLevelsJob run to the end, for a caller with no frames to spread it over. */
export function landuseLevels(areas: readonly WorldArea[]): Map<WorldArea, number> {
  const job = landuseLevelsJob(areas);
  for (let step = job.next(); ; step = job.next()) if (step.done) return step.value;
}
