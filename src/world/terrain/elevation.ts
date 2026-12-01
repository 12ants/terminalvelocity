/**
 * Real ground elevation, from Mapterhorn's terrain tiles (https://mapterhorn.com).
 *
 * The rest of the terrain code describes *relief*: how far a landuse mound stands over the
 * ground it sits on. This module describes the ground itself — a digital terrain model
 * resampled onto a regular grid in the local metre frame — and everything that asks "how
 * high is the ground here" adds the two (see terrain.ts's TerrainIndex.elevation).
 *
 * Mapterhorn serves 512px WebP tiles in the Terrarium encoding, lossless, in Web Mercator.
 * Over Stockholm they reach zoom 16, but a tile's vertical precision halves with each zoom
 * below that (0.25m at z13) and the water is flattened to one value per body (the Baltic
 * at 0.0, Mälaren at 1.0), which is what water.ts-style level finding leans on.
 *
 * Kept free of three.js and of the browser: the decode and the resampling are pure, so the
 * grid a snapshot is built on can be reproduced in a test from synthetic tiles.
 */
import { localToLngLat, pointInRing } from '@/world/geo';
import type { ChunkKey, LngLat, LocalPoint } from '@/world/types';

/** Mapterhorn's tile template. CORS-open and cached at the edge. */
export const ELEVATION_TILE_TEMPLATE = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';

/**
 * Zoom the world reads elevation at. z13 pixels are 4.9m across at Stockholm's latitude,
 * finer than the grid below samples them at, and a snapshot needs nine or twelve tiles
 * rather than the forty z14 would cost. Its 0.25m vertical steps would terrace a gentle
 * slope into visible contour bands; the smoothing pass is what hides them.
 */
export const ELEVATION_TILE_ZOOM = 13;
export const ELEVATION_TILE_SIZE = 512;

/**
 * Spacing of the elevation grid, in metres. Everything drawn on the ground is subdivided to
 * about this, so it is a direct multiplier on vertex counts: the ground mesh alone is
 * (extent / cell)^2 vertices. 8m keeps a residential street's camber and a hill's shoulder
 * and loses only what a driving game should lose anyway — kerb-height ledges and the
 * one-pixel spikes a DTM leaves at bridge abutments.
 */
export const ELEVATION_CELL_SIZE = 8;

/**
 * The grid at the performance tier (renderOptions.ts' groundCellSizeFor). Every ground layer
 * is cut on the grid's triangles (latticeDrape.ts), so over real elevation the ground,
 * landuse and roads in view were about nine tenths of a frame's vertices, nine times what
 * the same view held over the flat world; at 16m the landuse and the ground are about a
 * quarter of them and a road ribbon half. What goes is a slope's shoulder rounded over
 * another eight metres, which reads as gentler hills, not as a different place.
 */
export const COARSE_ELEVATION_CELL_SIZE = 16;

/** Smoothing passes of a [1 2 1] kernel over the grid. Two take the 0.25m terraces of z13
 * out of a slope without rounding a real hillside off. */
const ELEVATION_SMOOTHING_PASSES = 2;

/**
 * A snapshot's ground, row-major with rows running along +z: `heights[row * columns +
 * column]` is the ground at `(minX + column * cellSize, minZ + row * cellSize)`.
 *
 * Node positions are multiples of `cellSize` in the local frame, so two snapshots that
 * both cover a point hold the same nodes there, resampled from the same tiles — the ground
 * under a parked car does not move when the world restreams around it.
 */
export interface WorldElevation {
  minX: number;
  minZ: number;
  cellSize: number;
  columns: number;
  rows: number;
  heights: Float32Array;
}

/** Terrarium: height = R * 256 + G + B / 256 - 32768, metres. Alpha is ignored. */
export function decodeTerrarium(rgba: ArrayLike<number>, out?: Float32Array): Float32Array {
  const count = Math.floor(rgba.length / 4);
  const heights = out && out.length >= count ? out : new Float32Array(count);
  for (let pixel = 0, byte = 0; pixel < count; pixel += 1, byte += 4) {
    heights[pixel] = rgba[byte] * 256 + rgba[byte + 1] + rgba[byte + 2] / 256 - 32768;
  }
  return heights;
}

export interface LocalBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** The node lattice of a grid covering `bounds`, snapped outward to whole cells. */
export interface ElevationLattice {
  minX: number;
  minZ: number;
  cellSize: number;
  columns: number;
  rows: number;
}

/**
 * Most nodes one snapshot's grid may hold, on a side. A corridor fetched along a bus route
 * is long and thin; a grid much over 10km on a side means the caller's bounds are wrong.
 */
const MAX_LATTICE_SIDE = 1_400;

export function elevationLattice(bounds: LocalBounds, cellSize = ELEVATION_CELL_SIZE): ElevationLattice | null {
  if (![bounds.minX, bounds.maxX, bounds.minZ, bounds.maxZ].every(Number.isFinite)) return null;
  if (bounds.maxX < bounds.minX || bounds.maxZ < bounds.minZ) return null;
  const minX = Math.floor(bounds.minX / cellSize) * cellSize;
  const minZ = Math.floor(bounds.minZ / cellSize) * cellSize;
  const columns = Math.min(MAX_LATTICE_SIDE, Math.ceil((bounds.maxX - minX) / cellSize) + 1);
  const rows = Math.min(MAX_LATTICE_SIDE, Math.ceil((bounds.maxZ - minZ) / cellSize) + 1);
  return { minX, minZ, cellSize, columns, rows };
}

const DEG_TO_RAD = Math.PI / 180;

/** Web Mercator pixel coordinates (at `zoom`, 512px tiles) of a lng/lat. */
function mercatorPixel(point: LngLat, zoom: number, out: { x: number; y: number }): void {
  const scale = 2 ** zoom * ELEVATION_TILE_SIZE;
  const latitude = Math.max(-85.05112878, Math.min(85.05112878, point.lat)) * DEG_TO_RAD;
  out.x = ((point.lng + 180) / 360) * scale;
  out.y = ((1 - Math.asinh(Math.tan(latitude)) / Math.PI) / 2) * scale;
}

/** Every tile at `zoom` the lattice (and the one-pixel border bilinear sampling reads
 * past it) touches, row by row. */
export function elevationTileKeys(
  origin: LngLat,
  lattice: ElevationLattice,
  zoom = ELEVATION_TILE_ZOOM,
  apron = ELEVATION_SMOOTHING_PASSES,
): ChunkKey[] {
  const { minTileX, maxTileX, minTileY, maxTileY } = tileRange(origin, lattice, zoom, apron);
  const keys: ChunkKey[] = [];
  for (let y = minTileY; y <= maxTileY; y += 1) {
    for (let x = minTileX; x <= maxTileX; x += 1) keys.push({ z: zoom, x, y });
  }
  return keys;
}

function tileRange(origin: LngLat, lattice: ElevationLattice, zoom: number, apron: number) {
  const pad = apron * lattice.cellSize;
  const west = localToLngLat(origin, { x: lattice.minX - pad, z: 0 }).lng;
  const east = localToLngLat(origin, { x: lattice.minX + (lattice.columns - 1) * lattice.cellSize + pad, z: 0 }).lng;
  // +z is south.
  const north = localToLngLat(origin, { x: 0, z: lattice.minZ - pad }).lat;
  const south = localToLngLat(origin, { x: 0, z: lattice.minZ + (lattice.rows - 1) * lattice.cellSize + pad }).lat;
  const corner = { x: 0, y: 0 };
  mercatorPixel({ lng: west, lat: north }, zoom, corner);
  const minPixelX = corner.x - 1;
  const minPixelY = corner.y - 1;
  mercatorPixel({ lng: east, lat: south }, zoom, corner);
  const limit = 2 ** zoom - 1;
  return {
    minTileX: Math.max(0, Math.floor(minPixelX / ELEVATION_TILE_SIZE)),
    maxTileX: Math.min(limit, Math.floor((corner.x + 1) / ELEVATION_TILE_SIZE)),
    minTileY: Math.max(0, Math.floor(minPixelY / ELEVATION_TILE_SIZE)),
    maxTileY: Math.min(limit, Math.floor((corner.y + 1) / ELEVATION_TILE_SIZE)),
  };
}

/** Decoded tiles by `z/x/y`; a missing or null entry is a tile that could not be had. */
export type ElevationTiles = ReadonlyMap<string, Float32Array | null>;

export function elevationTileId(key: ChunkKey): string {
  return `${key.z}/${key.x}/${key.y}`;
}

/** Rows resampled between two yields of `resampleElevationJob`: a few milliseconds. */
const RESAMPLE_ROWS_PER_SLICE = 48;

/**
 * Resamples decoded tiles onto `lattice`: bilinear between pixel centres, then smoothed.
 * Returns null when not one node could be sampled (every tile missing).
 *
 * A generator so a caller on the main thread can spread it over frames; `resampleElevation`
 * runs it whole. The lattice is grown by the smoothing kernel's reach before sampling and
 * cropped after, so every node kept was smoothed over a full neighbourhood: a node near the
 * edge of one snapshot's grid comes out the same as it does in the middle of the next.
 */
export function* resampleElevationJob(
  origin: LngLat,
  lattice: ElevationLattice,
  tiles: ElevationTiles,
  zoom = ELEVATION_TILE_ZOOM,
): Generator<void, WorldElevation | null, void> {
  const apron = ELEVATION_SMOOTHING_PASSES;
  const columns = lattice.columns + apron * 2;
  const rows = lattice.rows + apron * 2;
  const minX = lattice.minX - apron * lattice.cellSize;
  const minZ = lattice.minZ - apron * lattice.cellSize;
  const { minTileX, maxTileX, minTileY, maxTileY } = tileRange(origin, lattice, zoom, apron);
  const tileColumns = maxTileX - minTileX + 1;
  const mosaic: Array<Float32Array | null> = [];
  for (let y = minTileY; y <= maxTileY; y += 1) {
    for (let x = minTileX; x <= maxTileX; x += 1) mosaic.push(tiles.get(`${zoom}/${x}/${y}`) ?? null);
  }
  const size = ELEVATION_TILE_SIZE;
  const pixel = (globalX: number, globalY: number): number => {
    const tileX = Math.floor(globalX / size);
    const tileY = Math.floor(globalY / size);
    const column = tileX - minTileX;
    const row = tileY - minTileY;
    if (column < 0 || column >= tileColumns || row < 0 || tileY > maxTileY) return Number.NaN;
    const tile = mosaic[row * tileColumns + column];
    if (!tile) return Number.NaN;
    return tile[(globalY - tileY * size) * size + (globalX - tileX * size)];
  };

  // The local frame is equirectangular, so a column of nodes shares one longitude and a row
  // one latitude: the Mercator pixel of every node is a column term plus a row term.
  const scratch = { x: 0, y: 0 };
  const pixelXs = new Float64Array(columns);
  for (let column = 0; column < columns; column += 1) {
    mercatorPixel(localToLngLat(origin, { x: minX + column * lattice.cellSize, z: 0 }), zoom, scratch);
    pixelXs[column] = scratch.x - 0.5;
  }
  const raw = new Float32Array(columns * rows);
  let sampled = 0;
  for (let row = 0; row < rows; row += 1) {
    if (row > 0 && row % RESAMPLE_ROWS_PER_SLICE === 0) yield;
    mercatorPixel(localToLngLat(origin, { x: 0, z: minZ + row * lattice.cellSize }), zoom, scratch);
    const v = scratch.y - 0.5;
    const y0 = Math.floor(v);
    const fy = v - y0;
    for (let column = 0; column < columns; column += 1) {
      const u = pixelXs[column];
      const x0 = Math.floor(u);
      const fx = u - x0;
      const h00 = pixel(x0, y0);
      const h10 = pixel(x0 + 1, y0);
      const h01 = pixel(x0, y0 + 1);
      const h11 = pixel(x0 + 1, y0 + 1);
      const value = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
      raw[row * columns + column] = value;
      if (value === value) sampled += 1;
    }
  }
  if (sampled === 0) return null;
  if (sampled < raw.length) fillMissing(raw, columns, rows);
  yield;
  let smoothed: Float32Array = raw;
  for (let pass = 0; pass < ELEVATION_SMOOTHING_PASSES; pass += 1) smoothed = smoothOnce(smoothed, columns, rows);
  yield;

  const heights = new Float32Array(lattice.columns * lattice.rows);
  for (let row = 0; row < lattice.rows; row += 1) {
    const from = (row + apron) * columns + apron;
    heights.set(smoothed.subarray(from, from + lattice.columns), row * lattice.columns);
  }
  return { ...lattice, heights };
}

export function resampleElevation(
  origin: LngLat,
  lattice: ElevationLattice,
  tiles: ElevationTiles,
  zoom = ELEVATION_TILE_ZOOM,
): WorldElevation | null {
  const job = resampleElevationJob(origin, lattice, tiles, zoom);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/**
 * Fills the nodes no tile covered (NaN) from their nearest sampled neighbours, by repeated
 * dilation. A tile that failed to load is a hole in the ground otherwise, and a NaN reaching
 * the physics ground is a body that falls forever.
 */
function fillMissing(heights: Float32Array, columns: number, rows: number): void {
  let missing = true;
  for (let guard = 0; missing && guard < columns + rows; guard += 1) {
    missing = false;
    const before = heights.slice();
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const at = row * columns + column;
        if (before[at] === before[at]) continue;
        let sum = 0;
        let count = 0;
        if (column > 0 && before[at - 1] === before[at - 1]) { sum += before[at - 1]; count += 1; }
        if (column < columns - 1 && before[at + 1] === before[at + 1]) { sum += before[at + 1]; count += 1; }
        if (row > 0 && before[at - columns] === before[at - columns]) { sum += before[at - columns]; count += 1; }
        if (row < rows - 1 && before[at + columns] === before[at + columns]) { sum += before[at + columns]; count += 1; }
        if (count > 0) heights[at] = sum / count;
        else missing = true;
      }
    }
  }
  for (let at = 0; at < heights.length; at += 1) if (heights[at] !== heights[at]) heights[at] = 0;
}

/** One separable [1 2 1] / 4 pass, edges clamped. */
function smoothOnce(heights: Float32Array, columns: number, rows: number): Float32Array {
  const across = new Float32Array(heights.length);
  for (let row = 0; row < rows; row += 1) {
    const base = row * columns;
    for (let column = 0; column < columns; column += 1) {
      const left = heights[base + Math.max(0, column - 1)];
      const right = heights[base + Math.min(columns - 1, column + 1)];
      across[base + column] = (left + 2 * heights[base + column] + right) / 4;
    }
  }
  const out = new Float32Array(heights.length);
  for (let row = 0; row < rows; row += 1) {
    const up = Math.max(0, row - 1) * columns;
    const down = Math.min(rows - 1, row + 1) * columns;
    const here = row * columns;
    for (let column = 0; column < columns; column += 1) {
      out[here + column] = (across[up + column] + 2 * across[here + column] + across[down + column]) / 4;
    }
  }
  return out;
}

/**
 * The ground of one snapshot as a function of (x, z), scaled. The one thing everything that
 * stands on the ground reads, through terrain.ts's TerrainIndex.
 *
 * Interpolates across each cell as the two triangles the ground mesh draws it as — split on
 * the diagonal from its lowest (x, z) corner to its highest — rather than bilinearly. The
 * mesh is what the player sees their feet on, so the two have to be the same surface; a
 * bilinear sample stood a wheel a few centimetres off the drawn ground in every saddle.
 *
 * Outside the grid the nearest edge node answers, which leaves the far ground plane flat at
 * the grid's rim rather than dropping it to sea level.
 */
export class ElevationSampler {
  readonly minX: number;
  readonly minZ: number;
  readonly cellSize: number;
  readonly columns: number;
  readonly rows: number;
  readonly heights: Float32Array;
  readonly scale: number;
  private readonly inverseCell: number;

  constructor(elevation: WorldElevation, scale: number) {
    this.minX = elevation.minX;
    this.minZ = elevation.minZ;
    this.cellSize = elevation.cellSize;
    this.columns = elevation.columns;
    this.rows = elevation.rows;
    this.heights = elevation.heights;
    this.scale = scale;
    this.inverseCell = 1 / elevation.cellSize;
  }

  /** Scaled height of node (column, row), clamped onto the grid. */
  nodeHeight(column: number, row: number): number {
    const c = column < 0 ? 0 : column >= this.columns ? this.columns - 1 : column;
    const r = row < 0 ? 0 : row >= this.rows ? this.rows - 1 : row;
    return this.heights[r * this.columns + c] * this.scale;
  }

  heightAt(x: number, z: number): number {
    let u = (x - this.minX) * this.inverseCell;
    let v = (z - this.minZ) * this.inverseCell;
    const lastColumn = this.columns - 1;
    const lastRow = this.rows - 1;
    // Clamped before a cell is chosen: a flat index off the grid wraps onto another row.
    if (!(u > 0)) u = 0; else if (u > lastColumn) u = lastColumn;
    if (!(v > 0)) v = 0; else if (v > lastRow) v = lastRow;
    let column = Math.floor(u);
    let row = Math.floor(v);
    if (column >= lastColumn) column = Math.max(0, lastColumn - 1);
    if (row >= lastRow) row = Math.max(0, lastRow - 1);
    const fx = Math.min(1, u - column);
    const fz = Math.min(1, v - row);
    const heights = this.heights;
    const at = row * this.columns + column;
    const h00 = heights[at];
    const h10 = column < lastColumn ? heights[at + 1] : h00;
    const h01 = row < lastRow ? heights[at + this.columns] : h00;
    const h11 = column < lastColumn && row < lastRow ? heights[at + this.columns + 1] : (column < lastColumn ? h10 : h01);
    const height = fx >= fz
      ? h00 + fx * (h10 - h00) + fz * (h11 - h10)
      : h00 + fz * (h01 - h00) + fx * (h11 - h01);
    return height * this.scale;
  }

  /**
   * A smooth slope (dh/dx, dh/dz) at (x, z): each node's central difference, interpolated
   * bilinearly. Not the slope of the triangle the point is in, which jumps at every crease;
   * shading by that faceted the whole ground into the lattice's triangles. Lighting is all
   * this is for, and everything lit — the ground mesh, the roads and the landuse draped on
   * it — reads this one, so they shade alike where they lie on each other.
   */
  gradientAt(x: number, z: number, out: { x: number; z: number }): { x: number; z: number } {
    let u = (x - this.minX) * this.inverseCell;
    let v = (z - this.minZ) * this.inverseCell;
    const lastColumn = this.columns - 1;
    const lastRow = this.rows - 1;
    if (!(u > 0)) u = 0; else if (u > lastColumn) u = lastColumn;
    if (!(v > 0)) v = 0; else if (v > lastRow) v = lastRow;
    const column = Math.min(Math.floor(u), Math.max(0, lastColumn - 1));
    const row = Math.min(Math.floor(v), Math.max(0, lastRow - 1));
    const fx = Math.min(1, u - column);
    const fz = Math.min(1, v - row);
    const gradients = this.nodeGradients();
    const right = column < lastColumn ? 1 : 0;
    const down = row < lastRow ? this.columns : 0;
    const a = (row * this.columns + column) * 2;
    const b = a + right * 2;
    const c = a + down * 2;
    const d = c + right * 2;
    const w00 = (1 - fx) * (1 - fz);
    const w10 = fx * (1 - fz);
    const w01 = (1 - fx) * fz;
    const w11 = fx * fz;
    out.x = gradients[a] * w00 + gradients[b] * w10 + gradients[c] * w01 + gradients[d] * w11;
    out.z = gradients[a + 1] * w00 + gradients[b + 1] * w10 + gradients[c + 1] * w01 + gradients[d + 1] * w11;
    return out;
  }

  private gradients: Float32Array | null = null;

  /** Each node's central-difference slope (dh/dx, dh/dz), scaled, worked out once. */
  private nodeGradients(): Float32Array {
    if (this.gradients) return this.gradients;
    const { columns, rows } = this;
    const gradients = new Float32Array(columns * rows * 2);
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const left = Math.max(0, column - 1);
        const right = Math.min(columns - 1, column + 1);
        const up = Math.max(0, row - 1);
        const down = Math.min(rows - 1, row + 1);
        const at = (row * columns + column) * 2;
        gradients[at] = (this.nodeHeight(right, row) - this.nodeHeight(left, row)) / (((right - left) || 1) * this.cellSize);
        gradients[at + 1] = (this.nodeHeight(column, down) - this.nodeHeight(column, up)) / (((down - up) || 1) * this.cellSize);
      }
    }
    this.gradients = gradients;
    return gradients;
  }
}

const samplers = new WeakMap<WorldElevation, Map<number, ElevationSampler>>();

/**
 * The sampler for a snapshot's grid at a scale, or null when there is no ground to add —
 * no grid, or the elevation setting at 0. One instance per (grid, scale), so the renderer
 * and the physics, which each build their own terrain index from the same snapshot, share
 * it, and the per-sampler caches hung off it (water levels) are filled once.
 */
export function elevationSamplerFor(elevation: WorldElevation | null | undefined, scale: number): ElevationSampler | null {
  if (!elevation || !(scale > 0) || elevation.columns < 1 || elevation.rows < 1) return null;
  let byScale = samplers.get(elevation);
  if (!byScale) {
    byScale = new Map();
    samplers.set(elevation, byScale);
  }
  let sampler = byScale.get(scale);
  if (!sampler) {
    sampler = new ElevationSampler(elevation, scale);
    byScale.set(scale, sampler);
  }
  return sampler;
}

/** Most interior points a water level is sampled from; the stride grows past this. The
 * runtime asks for every polygon of a snapshot in one go as it arrives, and each sample is
 * a point-in-ring test against rings of thousands of vertices (the Baltic); the surface is
 * one flat value, so a hundred and fifty find it as surely as more. */
const WATER_LEVEL_SAMPLES = 150;
/** Width of a water level histogram bin. Finer than z13's 0.25m steps, so two bodies a
 * step apart (the Baltic and Mälaren meet at Slussen a metre apart) never share one. */
const WATER_LEVEL_BIN = 0.1;

const waterLevels = new WeakMap<ElevationSampler, WeakMap<readonly LocalPoint[], number>>();

/**
 * The ground level a water polygon's surface lies at: the commonest height in it.
 *
 * The DTM is hydro-flattened — every pixel of a lake carries the same value — so the mode
 * over points inside it is the lake's own surface, exactly, however much of the polygon's
 * shore runs along a cliff. The shore itself is the worst place to ask: a pixel there is
 * half land, and the tallest ground under the ring's vertices put Riddarfjärden at the top
 * of the Södermalm cliffs. Only the lower half of the samples is counted, so a small pond
 * with more of its samples on the bank than on the water still finds the water.
 *
 * Cached per (sampler, ring): the renderer and the water index both ask for every polygon
 * of every snapshot.
 */
export function waterLevelAt(ring: readonly LocalPoint[], sampler: ElevationSampler): number {
  let cache = waterLevels.get(sampler);
  if (!cache) {
    cache = new WeakMap();
    waterLevels.set(sampler, cache);
  }
  const cached = cache.get(ring);
  if (cached !== undefined) return cached;
  const samples: number[] = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    samples.push(sampler.heightAt(point.x, point.z));
    if (point.x < minX) minX = point.x;
    if (point.x > maxX) maxX = point.x;
    if (point.z < minZ) minZ = point.z;
    if (point.z > maxZ) maxZ = point.z;
  }
  if (samples.length === 0) return 0;
  const stride = Math.max(sampler.cellSize, Math.sqrt(((maxX - minX) * (maxZ - minZ)) / WATER_LEVEL_SAMPLES));
  const probe = { x: 0, z: 0 };
  for (let z = minZ + stride / 2; z < maxZ; z += stride) {
    for (let x = minX + stride / 2; x < maxX; x += stride) {
      probe.x = x;
      probe.z = z;
      if (pointInRing(probe, ring as LocalPoint[])) samples.push(sampler.heightAt(x, z));
    }
  }
  samples.sort((a, b) => a - b);
  const lower = samples.slice(0, Math.max(1, Math.ceil(samples.length / 2)));
  let best = lower[0];
  let bestCount = 0;
  for (let start = 0, end = 0; start < lower.length; start += 1) {
    while (end < lower.length && lower[end] - lower[start] < WATER_LEVEL_BIN) end += 1;
    if (end - start > bestCount) {
      bestCount = end - start;
      best = lower[start + Math.floor((end - start) / 2)];
    }
  }
  cache.set(ring, best);
  return best;
}

/** Bounds, in the local frame, that a snapshot loaded around `center` (or along a corridor)
 * needs ground for: the data radius, and as far again as the surfaces built around a
 * player who has drifted to the edge of it reach. */
export function elevationBoundsFor(
  center: { x: number; z: number },
  radius: number,
  corridor?: { from: { x: number; z: number }; to: { x: number; z: number }; padMeters: number },
): LocalBounds {
  if (corridor) {
    const reach = corridor.padMeters + ELEVATION_BOUNDS_MARGIN;
    return {
      minX: Math.min(corridor.from.x, corridor.to.x) - reach,
      maxX: Math.max(corridor.from.x, corridor.to.x) + reach,
      minZ: Math.min(corridor.from.z, corridor.to.z) - reach,
      maxZ: Math.max(corridor.from.z, corridor.to.z) + reach,
    };
  }
  const reach = radius + ELEVATION_BOUNDS_MARGIN;
  return { minX: center.x - reach, maxX: center.x + reach, minZ: center.z - reach, maxZ: center.z + reach };
}

/**
 * Past the data radius: a surface build is made around the player, who can be most of a
 * restream away from the snapshot's centre, and draws terrain out to 1200m from there.
 */
const ELEVATION_BOUNDS_MARGIN = 600;
