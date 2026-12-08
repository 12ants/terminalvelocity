/**
 * How built-up the ground is, and the colour that makes it: paved grey in the dense city,
 * the old green-grey verge in the suburbs, greener still out where nothing is built.
 *
 * One colour for the whole 6km ground plane, and one per landuse kind, read as the same
 * lawn under Gamla stan and under a field outside Nacka. The density is the share of the
 * ground covered by building footprints, per coarse cell, so it follows the city rather
 * than any one polygon: a landuse blanket that runs from the centre to the suburbs greys
 * where it is built over and greens where it is not.
 *
 * Pure, and computed once per snapshot (threeWorld caches it like the building metrics).
 */
import * as THREE from 'three';

import type { LocalPoint, WorldBuilding } from '@/world/types';

export interface DensityGrid {
  cellSize: number;
  minX: number;
  minZ: number;
  columns: number;
  rows: number;
  /** 0..1 per cell, `row * columns + column`, already smoothed over its neighbours. */
  density: Float32Array;
}

/** Coarse enough that a single block does not make an island of grey in a park, fine
 * enough that the centre's edge is a street or two wide rather than a district. */
const DENSITY_CELL_SIZE = 80;
/** Share of the ground under footprints at which the ground reads as fully city. The
 * stone city's blocks cover about half their cells; a villa suburb a tenth or less. */
const FULL_CITY_COVERAGE = 0.32;

function ringArea(ring: readonly LocalPoint[]): number {
  let twice = 0;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    twice += ring[previous].x * ring[index].z - ring[index].x * ring[previous].z;
  }
  return Math.abs(twice) / 2;
}

export function buildDensityGrid(buildings: readonly WorldBuilding[], cellSize = DENSITY_CELL_SIZE): DensityGrid | null {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  const centres: Array<{ x: number; z: number; area: number }> = [];
  for (const building of buildings) {
    const ring = building.rings[0];
    if (!ring || ring.length < 3) continue;
    let x = 0;
    let z = 0;
    for (const point of ring) {
      x += point.x;
      z += point.z;
    }
    x /= ring.length;
    z /= ring.length;
    const area = ringArea(ring);
    if (!Number.isFinite(x) || !Number.isFinite(z) || !(area > 0)) continue;
    centres.push({ x, z, area });
    if (x < minX) minX = x;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (z > maxZ) maxZ = z;
  }
  if (!centres.length) return null;
  // One cell of margin all round, so the smoothing below has somewhere to spread into.
  minX = Math.floor(minX / cellSize) * cellSize - cellSize;
  minZ = Math.floor(minZ / cellSize) * cellSize - cellSize;
  const columns = Math.floor((maxX - minX) / cellSize) + 2;
  const rows = Math.floor((maxZ - minZ) / cellSize) + 2;
  const coverage = new Float32Array(columns * rows);
  for (const centre of centres) {
    const column = Math.floor((centre.x - minX) / cellSize);
    const row = Math.floor((centre.z - minZ) / cellSize);
    coverage[row * columns + column] += centre.area;
  }
  const cellArea = cellSize * cellSize;
  const density = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      // A 3x3 tent: the centre cell counts double, so a dense cell stays dense and the
      // edge between city and suburb fades over a cell rather than stepping at it.
      let sum = 0;
      let weight = 0;
      for (let dz = -1; dz <= 1; dz += 1) {
        const r = row + dz;
        if (r < 0 || r >= rows) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const c = column + dx;
          if (c < 0 || c >= columns) continue;
          const w = dx === 0 && dz === 0 ? 2 : 1;
          sum += coverage[r * columns + c] * w;
          weight += w;
        }
      }
      density[row * columns + column] = Math.min(1, sum / weight / cellArea / FULL_CITY_COVERAGE);
    }
  }
  return { cellSize, minX, minZ, columns, rows, density };
}

/** Density at a point, bilinear between cell centres. 0 off the grid: range-checked before
 * any key is built, since a flat key wraps one column off the edge onto the next row. */
export function densityAt(grid: DensityGrid | null, x: number, z: number): number {
  if (!grid) return 0;
  const fx = (x - grid.minX) / grid.cellSize - 0.5;
  const fz = (z - grid.minZ) / grid.cellSize - 0.5;
  const c0 = Math.floor(fx);
  const r0 = Math.floor(fz);
  const tx = fx - c0;
  const tz = fz - r0;
  const at = (column: number, row: number) => (
    column < 0 || column >= grid.columns || row < 0 || row >= grid.rows ? 0 : grid.density[row * grid.columns + column]
  );
  const top = at(c0, r0) * (1 - tx) + at(c0 + 1, r0) * tx;
  const bottom = at(c0, r0 + 1) * (1 - tx) + at(c0 + 1, r0 + 1) * tx;
  return top * (1 - tz) + bottom * tz;
}

/** Open country, the suburbs' verge, and the city's worn paving and packed gravel: kept
 * close in tone and low in saturation so transitions across the landscape stay seamless. */
const OPEN_GROUND = new THREE.Color(0x7c886e);
const SUBURB_GROUND = new THREE.Color(0x81867b);
const CITY_GROUND = new THREE.Color(0x7a7b77);

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** The bare ground's colour at a density, into `target`. */
export function groundToneFor(density: number, target: THREE.Color): THREE.Color {
  if (density < 0.08) return target.copy(OPEN_GROUND).lerp(SUBURB_GROUND, density / 0.08);
  return target.copy(SUBURB_GROUND).lerp(CITY_GROUND, smoothstep(0.12, 0.75, density));
}

/** Landuse that is built on, rather than planted: these grey with the city round them.
 * Parks, woods and water keep their own colour wherever they are. */
const BUILT_LANDUSE: ReadonlySet<string> = new Set([
  'residential', 'commercial', 'retail', 'industrial', 'railway', 'school', 'university',
  'hospital', 'brownfield', 'construction', 'military', 'garages', 'religious',
  'kindergarten', 'college', 'education', 'suburb', 'neighbourhood', 'quarter',
]);

/** How far a built landuse polygon's colour goes toward the city's grey, at the density
 * where it stands. Not the whole way: a block's yard still reads apart from the street. */
const BUILT_LANDUSE_GREYING = 0.7;

/** How much of the city the ground takes on at a density, 0..1. */
export function cityShare(density: number): number {
  return smoothstep(0.1, 0.8, density);
}

/** How much of the city a landuse polygon of this kind takes on at the density where it
 * stands, 0..1: none for anything planted. */
export function landuseCityShare(kind: string, density: number): number {
  return BUILT_LANDUSE.has(kind) ? cityShare(density) : 0;
}

/** A built landuse polygon's colour at the density where it stands, in place. */
export function toneLanduse(kind: string, color: THREE.Color, density: number): THREE.Color {
  const share = landuseCityShare(kind, density);
  return share > 0 ? color.lerp(CITY_GROUND, BUILT_LANDUSE_GREYING * share) : color;
}
