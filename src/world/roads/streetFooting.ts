/**
 * How far over the bare ground the streets lie: the carriageways, the paths and the squares
 * as they are drawn (roadSurfaceMesh.ts), with the pavements and refuge islands on top
 * (sidewalks.ts). Physics adds it to the terrain (tunnelGround.ts's composeGroundHeight).
 *
 * Until 2026-12-27 a street at grade was answered for by the terrain alone, which is 4 cm
 * under the asphalt and 12 cm under a pavement: every wheel, hoof and shoe on a street was
 * sunk that far in it, and a car drove through kerbs.
 *
 * A rise rather than a height: a snapshot's ground is swapped seconds before its streets are
 * built, and a height kept from the last ground would hold a car up in the air until then.
 */
import type { SurfaceTriangles } from './roadSurfaceMesh';
import type { PavementIndex } from './sidewalks';
import { topOnGrid, triangleGridOf } from './triangleGrid';
import { SURFACE_TILE } from './roadSurface';
import type { Box } from './polygonOps';
import { terrainReliefAtXZIndexed, type TerrainIndex } from '@/world/terrain/terrain';

/** Past this over the ground a surface is a platform, a solid of its own (platforms.ts):
 * taken as ground, it would throw up a wheel that came against its side. */
export const MAX_STREET_RISE = 0.25;

/** One planner tile's surfaces, in the relief frame they were laid in. */
export interface LaidTile {
  box: Box;
  surfaces: SurfaceTriangles[];
}

export interface StreetFooting {
  /** The streets' top over (x, z) in the relief frame, or null off them all. */
  topAt(x: number, z: number): number | null;
}

/** The streets of `tiles`. A tile's triangles are filed the first time something stands on
 * it: a world has hundreds of tiles, and only those round the player are ever asked. */
export function createStreetFooting(tiles: readonly LaidTile[]): StreetFooting | null {
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
  for (const { box } of tiles) {
    minX = Math.min(minX, box.minX);
    minZ = Math.min(minZ, box.minZ);
    maxX = Math.max(maxX, box.maxX);
    maxZ = Math.max(maxZ, box.maxZ);
  }
  if (!(maxX > minX)) return null;
  const columns = Math.round((maxX - minX) / SURFACE_TILE);
  const byCell = new Map<number, SurfaceTriangles[]>();
  for (const { box, surfaces } of tiles) {
    byCell.set(Math.round((box.minZ - minZ) / SURFACE_TILE) * columns + Math.round((box.minX - minX) / SURFACE_TILE), surfaces);
  }
  return {
    topAt(x, z) {
      // Off the extent first: a key built outside it lands in another row.
      if (x < minX || x >= maxX || z < minZ || z >= maxZ) return null;
      const surfaces = byCell.get(Math.floor((z - minZ) / SURFACE_TILE) * columns + Math.floor((x - minX) / SURFACE_TILE));
      if (!surfaces) return null;
      let best: number | null = null;
      for (const surface of surfaces) {
        const grid = triangleGridOf(surface);
        const top = grid && topOnGrid(grid, surface, x, z);
        if (top !== null && (best === null || top > best)) best = top;
      }
      return best;
    },
  };
}

/** How far the drawn street or paving stands over the ground at (x, z): 0 off both, and
 * never less. Both are in the relief frame, so the elevation of `ground` is left out. */
export function streetRise(
  x: number, z: number, streets: StreetFooting | null, paving: PavementIndex | null, ground: TerrainIndex,
): number {
  const street = streets?.topAt(x, z) ?? null;
  const paved = paving?.topAt(x, z) ?? null;
  if (street === null && paved === null) return 0;
  const relief = terrainReliefAtXZIndexed(x, z, ground);
  const over = (top: number | null) => (top !== null && top - relief <= MAX_STREET_RISE ? top - relief : 0);
  return Math.max(0, over(street), over(paved));
}
