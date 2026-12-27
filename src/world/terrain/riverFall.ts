/**
 * The surface of a river that falls along its length.
 *
 * Every water polygon was one flat sheet at its commonest ground height. A lake is, but a
 * river through a mountain town drops tens of metres inside one map tile: the Vispa in
 * Zermatt stood over its own banks like a wall at the low end and lay in a trench at the
 * other. Such a river follows the ground it was surveyed on instead, level from bank to
 * bank. One that hardly falls stays the flat sheet it was, so a city's rivers do not take
 * on the bumps the ground model has at every quay and bridge.
 */
import * as THREE from 'three';
import { pointInRing, ringBounds } from '@/world/geo';
import type { LocalPoint, WorldArea } from '@/world/types';
import { ringWinding, terrainHeightAtXZIndexed, WATER_SURFACE_EPSILON, type TerrainIndex } from './terrain';
import { waterSurfaceHeightsJob } from './waterLevels';

/** World height of the water at (x, z). */
export type WaterSurfaceAt = (x: number, z: number) => number;

/** A river falls when its ground does by more than this, metres: over what a quay or a
 * bridge's abutment puts into the ground model along a level one. */
const MIN_FALL = 4;
/** Metres between the places along a shore its height is read, and the longest edge its
 * bands of shallows and foam are given. */
const SHORE_STEP = 12;
/** The longest edge of the drawn sheet's triangles, metres. */
const SHEET_EDGE = 20;
/** Steepest the surface runs, a rapid's. What a sample gets wrong is always too high, a
 * bank or a bridge, and this is how soon the water has dropped back from it. */
const MAX_SLOPE = 0.15;
/** Metres past a river's edge the water it runs into is looked for. */
const BEYOND_MOUTH = 0.5;
/** How far along the river that is looked for, metres: a bank 50 m over the water. */
const STEEP_REACH = 200;
/** Where across the river its ground is read, from this shore to the far one. */
const ACROSS = [0, 0.25, 0.5, 0.75, 1];
/** A river wider than this, metres, is read this far out. */
const MAX_ACROSS = 400;
/** How many samples either way along a shore speak for the river's width at one. */
const NEIGHBOURS = 3;
/** Side of the squares the samples are filed in, metres. */
const SAMPLE_CELL = 64;

interface Sample { x: number; z: number; height: number }

const known = new WeakMap<TerrainIndex, WeakMap<readonly WorldArea[], Map<WorldArea, WaterSurfaceAt>>>();

/** The surface of each river of `water` that falls. Kept per snapshot: every build of the
 * water, and the index the swimmer asks, take the same one. */
export function fallingRivers(water: readonly WorldArea[], index: TerrainIndex): Map<WorldArea, WaterSurfaceAt> {
  const job = fallingRiversJob(water, index);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** `fallingRivers` in slices, for a build to have done before it first asks: a valley with a
 * river and its side arms is tens of milliseconds. */
export function* fallingRiversJob(water: readonly WorldArea[], index: TerrainIndex): Generator<void, Map<WorldArea, WaterSurfaceAt>, void> {
  let byWater = known.get(index);
  if (!byWater) known.set(index, byWater = new WeakMap());
  let found = byWater.get(water);
  if (!found) byWater.set(water, found = yield* findFalling(water, index));
  return found;
}

function* findFalling(water: readonly WorldArea[], index: TerrainIndex): Generator<void, Map<WorldArea, WaterSurfaceAt>, void> {
  const falling = new Map<WorldArea, WaterSurfaceAt>();
  if (!index.elevation) return falling;
  const groundAt = (x: number, z: number) => terrainHeightAtXZIndexed(x, z, index);
  const rivers = water.filter((area) => area.kind === 'river' && (area.rings[0]?.length ?? 0) >= 3);
  const boxes = new Map(rivers.map((area) => [area, ringBounds(area.rings[0])]));
  let levels: ReadonlyMap<WorldArea, number> | null = null;
  const seen = new Set<WorldArea>();
  for (const first of rivers) {
    if (seen.has(first)) continue;
    // A tile border cuts one river in two, and both halves must meet at it.
    seen.add(first);
    const pieces = [first];
    for (const piece of pieces) {
      if (!piece.seams?.some((ring) => ring?.some(Boolean))) continue;
      const box = boxes.get(piece)!;
      for (const other of rivers) {
        if (seen.has(other) || !other.seams?.some((ring) => ring?.some(Boolean))) continue;
        const near = boxes.get(other)!;
        if (near.minX > box.maxX + 1 || near.maxX < box.minX - 1 || near.minZ > box.maxZ + 1 || near.maxZ < box.minZ - 1) continue;
        seen.add(other);
        pieces.push(other);
      }
    }
    // Most rivers are level, and the shore alone says so without reading across.
    let low = Infinity;
    let high = -Infinity;
    for (const piece of pieces) for (const point of piece.rings[0]) {
      const height = groundAt(point.x, point.z);
      low = Math.min(low, height);
      high = Math.max(high, height);
    }
    if (high - low < MIN_FALL) continue;
    levels ??= yield* waterSurfaceHeightsJob(water, index);
    const samples: Sample[] = [];
    for (const piece of pieces) {
      const box = boxes.get(piece)!;
      const beside = water.filter((other) => {
        if (other.kind === 'river' || (other.rings[0]?.length ?? 0) < 3) return false;
        const near = ringBounds(other.rings[0]);
        return near.minX <= box.maxX + 1 && near.maxX >= box.minX - 1 && near.minZ <= box.maxZ + 1 && near.maxZ >= box.minZ - 1;
      });
      const known = levels;
      const levelBeside = (x: number, z: number) => {
        const into = beside.find(({ rings }) => pointInRing({ x, z }, rings[0]));
        return into ? known.get(into)! : Infinity;
      };
      samples.push(...shoreSamples(piece, groundAt, levelBeside));
      yield;
    }
    if (samples.length === 0) continue;
    const heights = samples.map((sample) => sample.height).sort((a, b) => a - b);
    const share = (part: number) => heights[Math.floor((heights.length - 1) * part)];
    if (share(0.95) - share(0.05) < MIN_FALL) continue;
    const surface = surfaceThrough(samples);
    for (const piece of pieces) falling.set(piece, surface);
    yield;
  }
  return falling;
}

/** The ground of the river at points along its shores, each the lowest across it there, and
 * at its mouth the level of the lake it runs into (`levelBeside`, Infinity for land). */
function shoreSamples(area: WorldArea, groundAt: WaterSurfaceAt, levelBeside: WaterSurfaceAt): Sample[] {
  const samples: Sample[] = [];
  area.rings.forEach((ring, ringIndex) => {
    if (ring.length < 3) return;
    // +1 where the water lies left of the way the ring runs, seen from above.
    const side = ringWinding(ring) * (ringIndex > 0 ? -1 : 1);
    const shore: Array<{ x: number; z: number; nx: number; nz: number; width: number }> = [];
    ring.forEach((a, edge) => {
      if (area.seams?.[ringIndex]?.[edge]) return;
      const b = ring[(edge + 1) % ring.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) return;
      const nx = (-(b.z - a.z) / length) * side;
      const nz = ((b.x - a.x) / length) * side;
      const parts = Math.max(1, Math.ceil(length / SHORE_STEP));
      for (let part = 0; part < parts; part += 1) {
        const t = (part + 0.5) / parts;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        shore.push({ x, z, nx, nz, width: widthAcross(area.rings, x, z, nx, nz) });
      }
    });
    shore.forEach(({ x, z, nx, nz, width }, at) => {
      // From the river's own end, or a corner of its bank, "across" runs down its length, to
      // ground far below: the shore either side says how wide it is there.
      let reach = width;
      for (let step = -NEIGHBOURS; step <= NEIGHBOURS; step += 1) {
        const near = shore[(at + step + shore.length * NEIGHBOURS) % shore.length];
        reach = Math.min(reach, near.width * 1.5);
      }
      let height = Infinity;
      for (const share of ACROSS) height = Math.min(height, groundAt(x + nx * reach * share, z + nz * reach * share));
      samples.push({ x, z, height: Math.min(height + WATER_SURFACE_EPSILON, levelBeside(x - nx * BEYOND_MOUTH, z - nz * BEYOND_MOUTH)) });
    });
  });
  return samples;
}

/** How far along (nx, nz) from a shore the next shore is. */
function widthAcross(rings: readonly LocalPoint[][], x: number, z: number, nx: number, nz: number): number {
  let nearest = MAX_ACROSS;
  for (const ring of rings) {
    for (let at = 0, previous = ring.length - 1; at < ring.length; previous = at, at += 1) {
      const ax = ring[previous].x - x;
      const az = ring[previous].z - z;
      const bx = ring[at].x - x;
      const bz = ring[at].z - z;
      const sideA = nx * az - nz * ax;
      const sideB = nx * bz - nz * bx;
      if ((sideA > 0) === (sideB > 0)) continue;
      const t = sideA / (sideA - sideB);
      const along = (ax + (bx - ax) * t) * nx + (az + (bz - az) * t) * nz;
      if (along > 0.01 && along < nearest) nearest = along;
    }
  }
  return nearest;
}

/** The surface through the samples, once none stands steeper than MAX_SLOPE over another. */
function surfaceThrough(samples: readonly Sample[]): WaterSurfaceAt {
  const { near } = sampleGrid(samples);
  const lowered = samples.map((sample) => {
    let height = sample.height;
    // Past this far, no sample is low enough to say anything about this one.
    near(sample.x, sample.z, STEEP_REACH, (other, distance) => {
      height = Math.min(height, other.height + distance * MAX_SLOPE);
    });
    return { x: sample.x, z: sample.z, height };
  });
  const grid = sampleGrid(lowered);
  return (x, z) => {
    let nearest = Infinity;
    for (let reach = SAMPLE_CELL; nearest === Infinity; reach *= 2) {
      grid.near(x, z, reach, (_sample, distance) => { nearest = Math.min(nearest, distance); });
    }
    // The samples about as near as the nearest, so mid-river both shores count alike, and
    // between two samples on one shore the surface runs from the one to the other.
    let sum = 0;
    let weights = 0;
    grid.near(x, z, nearest + SHORE_STEP * 4, (sample, distance) => {
      const weight = Math.exp((nearest - distance) / (SHORE_STEP / 2));
      sum += sample.height * weight;
      weights += weight;
    });
    return sum / weights;
  };
}

/** Finds the samples within a distance of a point. `near` never misses one, and never
 * gives one further off, so an empty answer means none is there. */
function sampleGrid(samples: readonly Sample[]) {
  const box = ringBounds(samples as readonly LocalPoint[] as LocalPoint[]);
  const columns = Math.floor((box.maxX - box.minX) / SAMPLE_CELL) + 1;
  const rows = Math.floor((box.maxZ - box.minZ) / SAMPLE_CELL) + 1;
  const cells: Array<Sample[] | undefined> = new Array(columns * rows);
  for (const sample of samples) {
    const key = Math.floor((sample.z - box.minZ) / SAMPLE_CELL) * columns + Math.floor((sample.x - box.minX) / SAMPLE_CELL);
    (cells[key] ??= []).push(sample);
  }
  return {
    near(x: number, z: number, reach: number, visit: (sample: Sample, distance: number) => void): void {
      const firstColumn = Math.max(0, Math.floor((x - reach - box.minX) / SAMPLE_CELL));
      const lastColumn = Math.min(columns - 1, Math.floor((x + reach - box.minX) / SAMPLE_CELL));
      const firstRow = Math.max(0, Math.floor((z - reach - box.minZ) / SAMPLE_CELL));
      const lastRow = Math.min(rows - 1, Math.floor((z + reach - box.minZ) / SAMPLE_CELL));
      for (let row = firstRow; row <= lastRow; row += 1) {
        for (let column = firstColumn; column <= lastColumn; column += 1) {
          for (const sample of cells[row * columns + column] ?? []) {
            const distance = Math.hypot(sample.x - x, sample.z - z);
            if (distance <= reach) visit(sample, distance);
          }
        }
      }
    },
  };
}

/** `area` with no edge longer than SHORE_STEP, for bands and banks that have to bend with their river. */
export function withShortEdges<T extends Pick<WorldArea, 'rings' | 'seams'>>(area: T): T {
  const seams: Array<readonly boolean[] | undefined> = [];
  const rings = area.rings.map((ring, ringIndex) => {
    const flags = area.seams?.[ringIndex];
    const points: LocalPoint[] = [];
    const cut: boolean[] = [];
    ring.forEach((a, edge) => {
      const b = ring[(edge + 1) % ring.length];
      const parts = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / SHORE_STEP));
      for (let part = 0; part < parts; part += 1) {
        points.push({ x: a.x + ((b.x - a.x) * part) / parts, z: a.z + ((b.z - a.z) * part) / parts });
        cut.push(flags?.[edge] ?? false);
      }
    });
    seams.push(flags ? cut : undefined);
    return points;
  });
  return { ...area, rings, seams: area.seams ? seams : undefined } as T;
}

/**
 * The flat sheet `flat`, bent onto `surfaceAt`, `offset` over it, and disposed. In triangles
 * short enough to bend: the triangulation puts one along a whole straight bank, and it stood
 * over every dip of the river there like a fin. Every edge is halved or not by its own length
 * alone, so the two triangles beside it always agree and the sheet has no cracks.
 */
export function bentSheet(flat: THREE.BufferGeometry, surfaceAt: WaterSurfaceAt, offset = 0): THREE.BufferGeometry {
  const from = flat.getAttribute('position');
  const uvFrom = flat.getAttribute('uv');
  const x: number[] = [];
  const z: number[] = [];
  const uv: number[] = [];
  for (let at = 0; at < from.count; at += 1) {
    x.push(from.getX(at));
    z.push(from.getZ(at));
    uv.push(uvFrom?.getX(at) ?? 0, uvFrom?.getY(at) ?? 0);
  }
  const middles = new Map<string, number>();
  /** The vertex halfway along an edge too long to stay whole, or -1. */
  const middle = (a: number, b: number): number => {
    if (Math.hypot(x[a] - x[b], z[a] - z[b]) <= SHEET_EDGE) return -1;
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let found = middles.get(key);
    if (found === undefined) {
      found = x.length;
      middles.set(key, found);
      x.push((x[a] + x[b]) / 2);
      z.push((z[a] + z[b]) / 2);
      uv.push((uv[a * 2] + uv[b * 2]) / 2, (uv[a * 2 + 1] + uv[b * 2 + 1]) / 2);
    }
    return found;
  };
  const indices: number[] = [];
  const index = flat.getIndex();
  const pending: number[] = index ? Array.from(index.array) : Array.from({ length: from.count }, (_, at) => at);
  while (pending.length > 0) {
    const c = pending.pop()!;
    const b = pending.pop()!;
    const a = pending.pop()!;
    const ab = middle(a, b);
    const bc = middle(b, c);
    const ca = middle(c, a);
    const cut = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
    if (cut === 0) indices.push(a, b, c);
    else if (cut === 3) pending.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
    else if (cut === 1) {
      if (ab >= 0) pending.push(a, ab, c, ab, b, c);
      else if (bc >= 0) pending.push(b, bc, a, bc, c, a);
      else pending.push(c, ca, b, ca, a, b);
    } else if (ab < 0) pending.push(c, ca, bc, ca, a, b, ca, b, bc);
    else if (bc < 0) pending.push(a, ab, ca, ab, b, c, ab, c, ca);
    else pending.push(b, bc, ab, bc, c, a, bc, a, ab);
  }
  const positions = new Float32Array(x.length * 3);
  const normals = new Float32Array(x.length * 3);
  for (let at = 0; at < x.length; at += 1) {
    positions[at * 3] = x[at];
    positions[at * 3 + 1] = surfaceAt(x[at], z[at]) + offset;
    positions[at * 3 + 2] = z[at];
    normals[at * 3 + 1] = 1;
  }
  const bent = new THREE.BufferGeometry();
  bent.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  bent.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  bent.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  bent.setIndex(indices);
  flat.dispose();
  return bent;
}
