/**
 * What the water lies in: a bank from the ground down past the surface along every shore,
 * and a bed under it. The ground is cut away over the water (waterOpening.ts), so without
 * them the edge of the ground is a sheet with nothing under it.
 *
 * The bed is flat and shallow, nothing like the one a body wades down (waterIndex.ts): it is
 * what shows through the water, and the shallows band draws the shelving on top.
 */
import * as THREE from 'three';
import { pointInRing } from '@/world/geo';
import { areaGeometry } from '@/world/build/geometry/buildingGeometry';
import type { WorldArea } from '@/world/types';
import { bentSheet } from './riverFall';
import { ringWinding } from './terrain';

/** How far under the surface the drawn bed lies, metres. */
export const WATER_BED_DEPTH = 1.2;
/** Stone and earth, wet and dark at the foot. */
const BANK_TOP = new THREE.Color(0x77746b);
const BANK_FOOT = new THREE.Color(0x343d3b);
const BED = new THREE.Color(0x2b4a55);
/** Water going over a weir. */
const FALL_TOP = new THREE.Color(0x8fb0b6);
const FALL_FOOT = new THREE.Color(0xc4d6d8);
/** Metres past a seam the water below it is looked for. */
const BEYOND = 0.5;

/** A water this one may end in a step down to, and its surface. */
export interface LowerWater { rings: WorldArea['rings']; surface: number }

export interface WaterBasin {
  /** Adds the bed and the banks of one polygon whose surface is at `surfaceAt`, which
   * `falls` says is not one level. Where it meets one of `lower`, a face down to it: the
   * sheets of two waters end at their border, and between them was a gap to look in through. */
  add(water: Pick<WorldArea, 'rings' | 'seams'>, surfaceAt: (x: number, z: number) => number, falls?: boolean, lower?: readonly LowerWater[]): void;
  /** All of it as one geometry, or null with no water added. */
  finish(): THREE.BufferGeometry | null;
}

/** `cellSize` is the elevation grid's, or null on flat ground: a bank over a hill needs a
 * vertex wherever the ground's own slope changes, or it stands clear of the edge. */
export function createWaterBasin(groundAt: (x: number, z: number) => number, cellSize: number | null): WaterBasin {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const vertex = (x: number, y: number, z: number, nx: number, ny: number, nz: number, color: THREE.Color) => {
    positions.push(x, y, z);
    normals.push(nx, ny, nz);
    colors.push(color.r, color.g, color.b);
    return positions.length / 3 - 1;
  };
  const step = cellSize === null ? Infinity : cellSize / 4;

  const addBank = (ring: WorldArea['rings'][number], seams: readonly boolean[] | undefined, island: boolean, surfaceAt: (x: number, z: number) => number, lower: readonly LowerWater[]) => {
    // +1 where the water lies left of the way the ring runs, seen from above.
    const side = ringWinding(ring) * (island ? -1 : 1);
    for (let edge = 0; edge < ring.length; edge += 1) {
      if (seams?.[edge] && !lower.length) continue;
      const a = ring[edge];
      const b = ring[(edge + 1) % ring.length];
      const length = Math.hypot(b.x - a.x, b.z - a.z);
      if (length < 1e-6) continue;
      const nx = (-(b.z - a.z) / length) * side;
      const nz = ((b.x - a.x) / length) * side;
      if (seams?.[edge]) {
        const beyond = { x: (a.x + b.x) / 2 - nx * BEYOND, z: (a.z + b.z) / 2 - nz * BEYOND };
        const below = lower.find(({ rings }) => pointInRing(beyond, rings[0]) && !rings.slice(1).some((hole) => pointInRing(beyond, hole)));
        if (!below) continue;
        const corners = [a, b].flatMap(({ x, z }) => [
          vertex(x, surfaceAt(x, z), z, -nx, 0, -nz, FALL_TOP), vertex(x, below.surface - 0.1, z, -nx, 0, -nz, FALL_FOOT),
        ]);
        const [topA, footA, topB, footB] = corners;
        // Wound to face the lower water, the other way from a bank.
        if (side > 0) indices.push(topA, topB, footA, topB, footB, footA);
        else indices.push(topA, footA, topB, topB, footA, footB);
        continue;
      }
      const parts = Math.max(1, Math.ceil(length / step));
      let top = -1;
      let bottom = -1;
      for (let part = 0; part <= parts; part += 1) {
        const t = part / parts;
        const x = a.x + (b.x - a.x) * t;
        const z = a.z + (b.z - a.z) * t;
        const surfaceY = surfaceAt(x, z);
        // Never below the surface: on a slope the survey puts under the lake's own level, the
        // bank is the lip that holds the water.
        const nextTop = vertex(x, Math.max(surfaceY, groundAt(x, z)), z, nx, 0, nz, BANK_TOP);
        const nextBottom = vertex(x, surfaceY - WATER_BED_DEPTH, z, nx, 0, nz, BANK_FOOT);
        if (part > 0) {
          // Wound to face the water.
          if (side > 0) indices.push(top, bottom, nextTop, nextTop, bottom, nextBottom);
          else indices.push(top, nextTop, bottom, nextTop, nextBottom, bottom);
        }
        top = nextTop;
        bottom = nextBottom;
      }
    }
  };

  return {
    add({ rings, seams }, surfaceAt, falls = false, lower = []) {
      const [outer, ...islands] = rings;
      if (!outer || outer.length < 3) return;
      const flat = areaGeometry(outer, falls ? 0 : surfaceAt(outer[0].x, outer[0].z) - WATER_BED_DEPTH, islands);
      const bed = falls ? bentSheet(flat, surfaceAt, -WATER_BED_DEPTH) : flat;
      const at = bed.getAttribute('position');
      const first = positions.length / 3;
      for (let index = 0; index < at.count; index += 1) vertex(at.getX(index), at.getY(index), at.getZ(index), 0, 1, 0, BED);
      const faces = bed.getIndex();
      if (faces) for (let index = 0; index < faces.count; index += 1) indices.push(first + faces.getX(index));
      bed.dispose();
      addBank(outer, seams?.[0], false, surfaceAt, lower);
      islands.forEach((ring, index) => {
        if (ring.length >= 3) addBank(ring, seams?.[index + 1], true, surfaceAt, lower);
      });
    },
    finish() {
      if (indices.length === 0) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      geometry.setIndex(indices);
      return geometry;
    },
  };
}
