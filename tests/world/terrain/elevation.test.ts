import { describe, expect, it } from 'vitest';
import {
  groundUnderSurface,
  COARSE_ELEVATION_CELL_SIZE,
  constrainInnerSeam,
  decodeTerrarium,
  ELEVATION_TILE_SIZE,
  ElevationSampler,
  elevationBoundsFor,
  elevationLattice,
  elevationSamplerFor,
  elevationTileId,
  elevationTileKeys,
  innerElevationLattice,
  LOW_ELEVATION_CELL_SIZE,
  resampleElevation,
  waterLevelAt,
  type ElevationLattice,
  type WorldElevation,
} from '@/world/terrain/elevation';
import type { LngLat } from '@/world/types';

const ORIGIN: LngLat = { lng: 18.176857, lat: 59.309383 };
const ZOOM = 13;

function encode(height: number): [number, number, number, number] {
  const value = height + 32768;
  const r = Math.floor(value / 256);
  const g = Math.floor(value - r * 256);
  const b = Math.round((value - r * 256 - g) * 256);
  return [r, g, b, 255];
}

/** Tiles over the lattice whose pixels carry `field(globalPixelX, globalPixelY)`. */
function tilesFor(lattice: ElevationLattice, field: (x: number, y: number) => number, skip?: (id: string) => boolean) {
  const tiles = new Map<string, Float32Array | null>();
  for (const key of elevationTileKeys(ORIGIN, lattice, ZOOM)) {
    const id = elevationTileId(key);
    if (skip?.(id)) continue;
    const heights = new Float32Array(ELEVATION_TILE_SIZE * ELEVATION_TILE_SIZE);
    for (let y = 0; y < ELEVATION_TILE_SIZE; y += 1) {
      for (let x = 0; x < ELEVATION_TILE_SIZE; x += 1) {
        heights[y * ELEVATION_TILE_SIZE + x] = field(key.x * ELEVATION_TILE_SIZE + x, key.y * ELEVATION_TILE_SIZE + y);
      }
    }
    tiles.set(id, heights);
  }
  return tiles;
}

function grid(columns: number, rows: number, at: (column: number, row: number) => number, cellSize = 8): WorldElevation {
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) for (let column = 0; column < columns; column += 1) heights[row * columns + column] = at(column, row);
  return { minX: 0, minZ: 0, cellSize, columns, rows, heights };
}

describe('decodeTerrarium', () => {
  it('reads R * 256 + G + B / 256 - 32768', () => {
    const rgba = new Uint8Array([...encode(0), ...encode(1.5), ...encode(-10.25), ...encode(91.5)]);
    expect(Array.from(decodeTerrarium(rgba))).toEqual([0, 1.5, -10.25, 91.5]);
  });
});

describe('elevationLattice', () => {
  it('snaps outward to whole cells, so two snapshots share node positions', () => {
    const a = elevationLattice({ minX: -13, maxX: 30, minZ: 5, maxZ: 9 }, 8)!;
    expect(a).toEqual({ minX: -16, minZ: 0, cellSize: 8, columns: 7, rows: 3 });
    const b = elevationLattice({ minX: 3, maxX: 60, minZ: -40, maxZ: 9 }, 8)!;
    expect(Math.abs((a.minX - b.minX) % 8)).toBe(0);
    expect(Math.abs((a.minZ - b.minZ) % 8)).toBe(0);
  });

  it('refuses bounds that are not finite', () => {
    expect(elevationLattice({ minX: Infinity, maxX: 1, minZ: 0, maxZ: 1 })).toBeNull();
  });

  it('pads a radial request past the data radius', () => {
    const bounds = elevationBoundsFor({ x: 100, z: -50 }, 1500);
    expect(bounds.minX).toBeLessThan(100 - 1500);
    expect(bounds.maxZ).toBeGreaterThan(-50 + 1500);
  });
});

describe('resampleElevation', () => {
  const lattice = elevationLattice({ minX: -400, maxX: 400, minZ: -300, maxZ: 300 })!;

  it('reproduces a flat tile exactly', () => {
    const elevation = resampleElevation(ORIGIN, lattice, tilesFor(lattice, () => 12.5), ZOOM)!;
    expect(elevation.columns).toBe(lattice.columns);
    expect(elevation.rows).toBe(lattice.rows);
    expect(Math.min(...elevation.heights)).toBeCloseTo(12.5, 5);
    expect(Math.max(...elevation.heights)).toBeCloseTo(12.5, 5);
  });

  it('follows a slope in pixel space, across tile seams', () => {
    // 0.1m per pixel eastward: ~2cm per metre at 4.9m pixels.
    const elevation = resampleElevation(ORIGIN, lattice, tilesFor(lattice, (x) => x * 0.1), ZOOM)!;
    const sampler = new ElevationSampler(elevation, 1);
    const west = sampler.heightAt(-300, 0);
    const east = sampler.heightAt(300, 0);
    const metresPerPixel = (2 * Math.PI * 6_378_137 * Math.cos(ORIGIN.lat * Math.PI / 180)) / (2 ** ZOOM * ELEVATION_TILE_SIZE);
    expect(east - west).toBeCloseTo((600 / metresPerPixel) * 0.1, 0);
  });

  it('gives the same height at a shared node whichever snapshot it is in', () => {
    const field = (x: number, y: number) => Math.sin(x / 9) * 4 + Math.cos(y / 13) * 3;
    const other = elevationLattice({ minX: -96, maxX: 700, minZ: -48, maxZ: 500 })!;
    const a = resampleElevation(ORIGIN, lattice, tilesFor(lattice, field), ZOOM)!;
    const b = resampleElevation(ORIGIN, other, tilesFor(other, field), ZOOM)!;
    const sa = new ElevationSampler(a, 1);
    const sb = new ElevationSampler(b, 1);
    for (const [x, z] of [[0, 0], [96, 40], [200, 200], [392, 296]]) {
      expect(sb.heightAt(x, z)).toBeCloseTo(sa.heightAt(x, z), 5);
    }
  });

  it('fills a missing tile from its neighbours and returns null when nothing loaded', () => {
    const keys = elevationTileKeys(ORIGIN, lattice, ZOOM).map(elevationTileId);
    expect(keys.length).toBeGreaterThan(1);
    const partial = resampleElevation(ORIGIN, lattice, tilesFor(lattice, () => 7, (id) => id === keys[0]), ZOOM)!;
    expect(partial.heights.every((height) => Math.abs(height - 7) < 1e-4)).toBe(true);
    expect(resampleElevation(ORIGIN, lattice, new Map(), ZOOM)).toBeNull();
  });
});

describe('resampleElevation on a grid as coarse as Low\'s', () => {
  const lattice = elevationLattice({ minX: -640, maxX: 640, minZ: -512, maxZ: 512 }, LOW_ELEVATION_CELL_SIZE)!;

  it('makes each node the mean of its cell, so what lies between nodes is not missed', () => {
    // Ridges a pixel wide, every other pixel: read at a point, a node is on one or between.
    const elevation = resampleElevation(ORIGIN, lattice, tilesFor(lattice, (x) => (x % 2) * 10), ZOOM)!;
    expect(Math.min(...elevation.heights)).toBeGreaterThan(4.4);
    expect(Math.max(...elevation.heights)).toBeLessThan(5.6);
    // A finer grid keeps its point read: the same ridges come through it whole.
    const fine = elevationLattice({ minX: -400, maxX: 400, minZ: -300, maxZ: 300 }, COARSE_ELEVATION_CELL_SIZE)!;
    const pointRead = resampleElevation(ORIGIN, fine, tilesFor(fine, (x) => (x % 2) * 10), ZOOM)!;
    expect(Math.max(...pointRead.heights) - Math.min(...pointRead.heights)).toBeGreaterThan(1);
  });

  it('gives the same height at a shared node whichever snapshot it is in, at its edge too', () => {
    const field = (x: number, y: number) => Math.sin(x / 9) * 4 + Math.cos(y / 13) * 3 + x * 0.02;
    const other = elevationLattice({ minX: 0, maxX: 1400, minZ: -128, maxZ: 900 }, LOW_ELEVATION_CELL_SIZE)!;
    const a = resampleElevation(ORIGIN, lattice, tilesFor(lattice, field), ZOOM)!;
    const b = resampleElevation(ORIGIN, other, tilesFor(other, field), ZOOM)!;
    const sa = new ElevationSampler(a, 1);
    const sb = new ElevationSampler(b, 1);
    // (640, 512) is the corner node of `lattice`, in the middle of `other`.
    for (const [x, z] of [[0, 0], [128, 64], [384, 320], [640, 512]]) {
      expect(sb.heightAt(x, z)).toBeCloseTo(sa.heightAt(x, z), 5);
    }
  });
});

describe('ElevationSampler', () => {
  const elevation = grid(4, 3, (column, row) => column * 2 + row * 10 + (column === 1 && row === 1 ? 3 : 0));

  it('is exact at the nodes', () => {
    const sampler = new ElevationSampler(elevation, 1);
    expect(sampler.heightAt(8, 8)).toBe(15);
    expect(sampler.heightAt(24, 16)).toBe(26);
  });

  it('interpolates each cell as the two triangles split on its low-to-high diagonal', () => {
    const sampler = new ElevationSampler(elevation, 1);
    // Cell (0,0): h00 = 0, h10 = 2, h01 = 10, h11 = 15. On the diagonal, the mean of its ends.
    expect(sampler.heightAt(4, 4)).toBeCloseTo(7.5, 6);
    // Below the diagonal (fx > fz): the triangle h00, h10, h11.
    expect(sampler.heightAt(6, 2)).toBeCloseTo(0 + 0.75 * 2 + 0.25 * (15 - 2), 6);
    // Above it: h00, h01, h11.
    expect(sampler.heightAt(2, 6)).toBeCloseTo(0 + 0.75 * 10 + 0.25 * (15 - 10), 6);
  });

  it('clamps to the rim outside the grid and scales', () => {
    const sampler = new ElevationSampler(elevation, 2);
    expect(sampler.heightAt(-50, -50)).toBe(0);
    expect(sampler.heightAt(500, 500)).toBe((3 * 2 + 2 * 10) * 2);
    expect(Number.isFinite(sampler.heightAt(Number.NaN, 3))).toBe(true);
  });

  it('is shared per grid and scale, and absent at scale 0', () => {
    expect(elevationSamplerFor(elevation, 1)).toBe(elevationSamplerFor(elevation, 1));
    expect(elevationSamplerFor(elevation, 0)).toBeNull();
    expect(elevationSamplerFor(undefined, 1)).toBeNull();
  });
});

describe('waterLevelAt', () => {
  it('finds a hydro-flattened lake under cliffs round its shore', () => {
    // A 200m lake at 1.0 whose shore is a 30m cliff.
    const elevation = grid(41, 41, (column, row) => {
      const x = column * 8;
      const z = row * 8;
      return x > 60 && x < 260 && z > 60 && z < 260 ? 1 : 31;
    });
    const sampler = new ElevationSampler(elevation, 1);
    const ring = [{ x: 64, z: 64 }, { x: 256, z: 64 }, { x: 256, z: 256 }, { x: 64, z: 256 }];
    expect(waterLevelAt(ring, sampler)).toBeCloseTo(1, 5);
  });
});

describe('nested elevation grids and parent-tile overzoom', () => {
  it('snaps innerElevationLattice to whole outer cells and constrains perimeter seams conformally', () => {
    const outer = grid(21, 21, (c, r) => c * 0.8 + r * 0.5 + Math.sin(c * 0.4) * 2, 16);
    const innerLattice = innerElevationLattice(outer, { minX: 50, maxX: 190, minZ: 40, maxZ: 210 }, 4)!;
    expect(innerLattice).not.toBeNull();
    expect((innerLattice.minX - outer.minX) % outer.cellSize).toBe(0);
    expect((innerLattice.minZ - outer.minZ) % outer.cellSize).toBe(0);
    expect(((innerLattice.columns - 1) * innerLattice.cellSize) % outer.cellSize).toBe(0);
    expect(((innerLattice.rows - 1) * innerLattice.cellSize) % outer.cellSize).toBe(0);

    const innerHeights = new Float32Array(innerLattice.columns * innerLattice.rows);
    for (let r = 0; r < innerLattice.rows; r += 1) {
      for (let c = 0; c < innerLattice.columns; c += 1) {
        const x = innerLattice.minX + c * innerLattice.cellSize;
        const z = innerLattice.minZ + r * innerLattice.cellSize;
        innerHeights[r * innerLattice.columns + c] = 5 + Math.sin(x / 11) * 3 + Math.cos(z / 13) * 2;
      }
    }
    const inner = { ...innerLattice, heights: innerHeights };
    constrainInnerSeam(outer, inner);

    const outerOnly = new ElevationSampler(outer, 1);
    const nested = new ElevationSampler({ ...outer, inner }, 1);
    const maxX = inner.minX + (inner.columns - 1) * inner.cellSize;
    const maxZ = inner.minZ + (inner.rows - 1) * inner.cellSize;

    // Along every perimeter edge (including quarter-points between outer nodes), outer and inner agree exactly.
    for (let x = inner.minX; x <= maxX; x += 1) {
      expect(nested.heightAt(x, inner.minZ)).toBeCloseTo(outerOnly.heightAt(x, inner.minZ), 4);
      expect(nested.heightAt(x, maxZ)).toBeCloseTo(outerOnly.heightAt(x, maxZ), 4);
    }
    for (let z = inner.minZ; z <= maxZ; z += 1) {
      expect(nested.heightAt(inner.minX, z)).toBeCloseTo(outerOnly.heightAt(inner.minX, z), 4);
      expect(nested.heightAt(maxX, z)).toBeCloseTo(outerOnly.heightAt(maxX, z), 4);
    }
    // Strictly inside inner, nested answers inner's finer relief rather than outer's.
    const cx = inner.minX + 20;
    const cz = inner.minZ + 20;
    expect(nested.heightAt(cx, cz)).toBeCloseTo(5 + Math.sin(cx / 11) * 3 + Math.cos(cz / 13) * 2, 4);
  });

  it('overzooms parent z13 tiles when z14 tiles are absent', () => {
    const lattice = elevationLattice({ minX: -128, maxX: 128, minZ: -128, maxZ: 128 }, 4)!;
    // Provide only z13 tiles carrying a smooth linear eastward ramp, while requesting z14.
    const z13Lattice = elevationLattice({ minX: -192, maxX: 192, minZ: -192, maxZ: 192 }, 8)!;
    const parentTiles = tilesFor(z13Lattice, (x) => 10 + x * 0.05);
    const resampled = resampleElevation(ORIGIN, lattice, parentTiles, 14, 13)!;
    expect(resampled).not.toBeNull();
    const sampler = new ElevationSampler(resampled, 1);
    expect(sampler.heightAt(100, 0)).toBeGreaterThan(sampler.heightAt(-100, 0) + 1.5);
    expect(resampled.heights.every(Number.isFinite)).toBe(true);
  });
});

describe('groundUnderSurface', () => {
  const size = 64;
  const tile = (height: (x: number, y: number) => number) =>
    Float32Array.from({ length: size * size }, (_, i) => height(i % size, Math.floor(i / size)));

  it('takes a tower off level ground and off a slope, and leaves the slope', () => {
    const slope = (x: number) => x * 2;
    const block = (x: number, y: number) => (x > 28 && x < 35 && y > 28 && y < 35 ? 40 : 0);
    const ground = groundUnderSurface(tile((x, y) => slope(x) + block(x, y)), size);
    for (let x = 8; x < 56; x += 1) expect(Math.abs(ground[32 * size + x] - slope(x))).toBeLessThanOrEqual(16);
    for (let x = 8; x < 56; x += 1) expect(ground[10 * size + x]).toBeCloseTo(slope(x));
    expect(Math.max(...groundUnderSurface(tile(block), size))).toBe(0);
  });

  it('keeps a hill wider than a city block', () => {
    const hill = (x: number, y: number) => Math.max(0, 200 - 10 * Math.hypot(x - 32, y - 32));
    expect(groundUnderSurface(tile(hill), size)[32 * size + 32]).toBeGreaterThan(140);
  });
});
