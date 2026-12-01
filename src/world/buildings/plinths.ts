/**
 * The masonry a building on a slope stands on.
 *
 * Every piece of a building is placed on the ground at its centroid (threeWorld's baseYOf),
 * which on real ground leaves the downhill side standing over the slope with daylight
 * under its walls. A plinth runs from the lowest ground under the footprint up to that
 * base, a few centimetres proud of the wall so it reads as a base course rather than
 * z-fighting with the facade over it, which is what a building cut into a hillside has.
 * The colliders reach the same depth (buildingColliders.ts).
 */
import * as THREE from 'three';
import { insetRing } from '@/world/terrain/terrain';
import type { LocalPoint } from '@/world/types';

/** A plinth is only worth drawing where the slope opens a gap wider than the walls' own
 * sink into the ground. */
export const PLINTH_MIN_DROP = 0.15;
/** How far it stands proud of the wall. */
const PLINTH_PROUD = 0.06;
/** How far above the base it reaches, over the wall's foot, and below the lowest ground. */
const PLINTH_OVERLAP = 0.25;
const PLINTH_SINK = 0.3;

export interface PlinthFootprint {
  ring: readonly LocalPoint[];
  /** The ground at the centroid, which the building stands on. */
  base: number;
  /** The lowest ground under any corner. */
  low: number;
}

/** One merged geometry for every footprint whose ground drops far enough under it, or null
 * when none does. Walls only: the top is inside the building and the bottom in the ground. */
export function buildPlinthGeometry(footprints: readonly PlinthFootprint[]): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const normals: number[] = [];
  for (const { ring, base, low } of footprints) {
    if (ring.length < 3 || !(base - low > PLINTH_MIN_DROP)) continue;
    const outline = insetRing(ring as LocalPoint[], -PLINTH_PROUD);
    let area = 0;
    for (let index = 0; index < outline.length; index += 1) {
      const a = outline[index];
      const b = outline[(index + 1) % outline.length];
      area += a.x * b.z - b.x * a.z;
    }
    // (dz, -dx) points out of a ring of positive signed area.
    const outward = area > 0 ? 1 : -1;
    const bottom = low - PLINTH_SINK;
    const top = base + PLINTH_OVERLAP;
    for (let index = 0; index < outline.length; index += 1) {
      const a = outline[index];
      const b = outline[(index + 1) % outline.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-3) continue;
      const nx = (dz / length) * outward;
      const nz = (-dx / length) * outward;
      const corners: Array<[number, number, number]> = [[a.x, bottom, a.z], [b.x, bottom, b.z], [b.x, top, b.z], [a.x, top, a.z]];
      const order = outward > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
      for (const corner of order) {
        positions.push(...corners[corner]);
        normals.push(nx, 0, nz);
      }
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  return geometry;
}
