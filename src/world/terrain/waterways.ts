/**
 * Linear waterways (streams, canals, rivers, ditches, drains) as one merged terrain-draped
 * ribbon geometry sharing the world's animated water material.
 *
 * Segments whose span already falls inside mapped polygon water (`WorldData.water`) are
 * skipped so river centerlines do not duplicate or z-fight with lake/river polygon sheets.
 */
import * as THREE from 'three';

import { isInAnyWater } from '@/world/roads/roadClearance';
import type { LocalPoint, WorldArea, WorldWaterway } from '@/world/types';

/** Slight lift over the relief surface so draped stream ribbons clear terrain triangles
 * cleanly without floating visibly above their banks. */
const WATERWAY_RELIEF_OFFSET = 0.03;
const WAYS_PER_YIELD = 24;
const UV_TILE_METERS = 20;

export interface WaterwayBuildOptions {
  /** Ground height at (x, z) in the relief frame (or absolute height on flat worlds). */
  heightAt: (x: number, z: number) => number;
  /** Mapped polygon water sheets to exclude overlapping linear waterway spans from. */
  water: readonly WorldArea[];
}

/** Splits a waterway polyline into contiguous runs whose segment midpoints lie outside
 * mapped polygon water sheets. */
export function visibleWaterwayRuns(
  points: readonly LocalPoint[],
  water: readonly WorldArea[],
): LocalPoint[][] {
  if (points.length < 2) return [];
  if (water.length === 0) return [points as LocalPoint[]];
  const runs: LocalPoint[][] = [];
  let current: LocalPoint[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const a = points[index - 1];
    const b = points[index];
    const midX = (a.x + b.x) * 0.5;
    const midZ = (a.z + b.z) * 0.5;
    if (isInAnyWater(midX, midZ, water)) {
      if (current.length >= 2) runs.push(current);
      current = [];
      continue;
    }
    if (current.length === 0) current.push(a);
    current.push(b);
  }
  if (current.length >= 2) runs.push(current);
  return runs;
}

/**
 * Builds one indexed BufferGeometry for all visible waterways, sliced by waterway count.
 * Returns null when no visible segments remain.
 */
export function* buildWaterwaysGeometryJob(
  waterways: readonly WorldWaterway[],
  options: WaterwayBuildOptions,
): Generator<void, THREE.BufferGeometry | null, void> {
  if (!waterways.length) return null;
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let wayIndex = 0; wayIndex < waterways.length; wayIndex += 1) {
    if (wayIndex > 0 && wayIndex % WAYS_PER_YIELD === 0) yield;
    const waterway = waterways[wayIndex];
    if (waterway.points.length < 2 || !(waterway.width > 0)) continue;
    const halfWidth = waterway.width * 0.5;
    const runs = visibleWaterwayRuns(waterway.points, options.water);
    for (const run of runs) {
      const baseVertex = positions.length / 3;
      for (let i = 0; i < run.length; i += 1) {
        const curr = run[i];
        const prev = run[Math.max(0, i - 1)];
        const next = run[Math.min(run.length - 1, i + 1)];
        let dx = next.x - prev.x;
        let dz = next.z - prev.z;
        const len = Math.hypot(dx, dz);
        if (len > 1e-6) {
          dx /= len;
          dz /= len;
        } else {
          dx = 1;
          dz = 0;
        }
        // Perpendicular left normal in x/z.
        const nx = -dz;
        const nz = dx;
        const lx = curr.x + nx * halfWidth;
        const lz = curr.z + nz * halfWidth;
        const rx = curr.x - nx * halfWidth;
        const rz = curr.z - nz * halfWidth;
        const ly = options.heightAt(lx, lz) + WATERWAY_RELIEF_OFFSET;
        const ry = options.heightAt(rx, rz) + WATERWAY_RELIEF_OFFSET;

        positions.push(lx, ly, lz, rx, ry, rz);
        normals.push(0, 1, 0, 0, 1, 0);
        uvs.push(lx / UV_TILE_METERS, lz / UV_TILE_METERS, rx / UV_TILE_METERS, rz / UV_TILE_METERS);
      }
      for (let i = 0; i < run.length - 1; i += 1) {
        const v0 = baseVertex + i * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        // Wound upward (+Y normal).
        indices.push(v0, v1, v2, v2, v1, v3);
      }
    }
  }

  if (indices.length === 0) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const vertexCount = positions.length / 3;
  geometry.setIndex(
    vertexCount > 65_535
      ? new THREE.Uint32BufferAttribute(indices, 1)
      : new THREE.Uint16BufferAttribute(indices, 1),
  );
  geometry.computeBoundingSphere();
  return geometry;
}

export function buildWaterwaysGeometry(
  waterways: readonly WorldWaterway[],
  options: WaterwayBuildOptions,
): THREE.BufferGeometry | null {
  const job = buildWaterwaysGeometryJob(waterways, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}
