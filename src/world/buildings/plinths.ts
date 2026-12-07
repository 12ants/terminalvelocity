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
import { parsedColor } from '@/world/render/parsedColor';
import type { LocalPoint } from '@/world/types';
import { PLINTH_STONE_HEX, plinthColorForWall } from './facadePalette';

/** A plinth is only worth drawing where the slope opens a gap wider than the walls' own
 * sink into the ground. */
export const PLINTH_MIN_DROP = 0.15;
/** How far it stands proud of the wall. */
const PLINTH_PROUD = 0.06;
/** How far above the base it reaches, over the wall's foot, and below the lowest ground. */
const PLINTH_OVERLAP = 0.25;
const PLINTH_SINK = 0.3;

export interface PlinthDoorCutout {
  /** World endpoints of the door opening along its facade wall. */
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  /** World Y of the door's threshold bottom; plinth stays at or below this across the opening. */
  bottom: number;
}

export interface PlinthFootprint {
  ring: readonly LocalPoint[];
  /** The ground at the centroid, which the building stands on. */
  base: number;
  /** The lowest ground under any corner. */
  low: number;
  /** Optional wall colour so the plinth harmonizes with the building above it. */
  wallColor?: string;
  /** Optional door openings whose thresholds drop below `base + PLINTH_OVERLAP`. */
  doors?: readonly PlinthDoorCutout[];
}

const DEFAULT_PLINTH_COLOR = new THREE.Color(PLINTH_STONE_HEX);

/** One merged geometry for every footprint whose ground drops far enough under it, or null
 * when none does. Walls only: the top is inside the building and the bottom in the ground.
 * Where a downhill door sits below the plinth's top, that stretch of plinth is lowered to
 * the door's bottom so the proud skirt never bricks over the doorway. */
export function buildPlinthGeometry(footprints: readonly PlinthFootprint[]): THREE.BufferGeometry | null {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const plinthColor = new THREE.Color();
  const DOOR_PAD = 0.08;
  const DOOR_EDGE_TOL = 0.25;

  const pushQuad = (
    ax: number,
    az: number,
    bx: number,
    bz: number,
    quadBottom: number,
    quadTop: number,
    nx: number,
    nz: number,
    outward: number,
  ) => {
    if (!(quadTop > quadBottom + 1e-4)) return;
    const corners: Array<[number, number, number]> = [
      [ax, quadBottom, az],
      [bx, quadBottom, bz],
      [bx, quadTop, bz],
      [ax, quadTop, az],
    ];
    const order = outward > 0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3];
    for (const corner of order) {
      positions.push(...corners[corner]);
      normals.push(nx, 0, nz);
      colors.push(plinthColor.r, plinthColor.g, plinthColor.b);
    }
  };

  for (const { ring, base, low, wallColor, doors } of footprints) {
    if (ring.length < 3 || !(base - low > PLINTH_MIN_DROP)) continue;
    if (wallColor) {
      plinthColorForWall(parsedColor(wallColor), plinthColor);
    } else {
      plinthColor.copy(DEFAULT_PLINTH_COLOR);
    }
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
    const loweredDoors = doors?.filter((door) => door.bottom < top - 0.01) ?? [];
    for (let index = 0; index < outline.length; index += 1) {
      const a = outline[index];
      const b = outline[(index + 1) % outline.length];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const length = Math.hypot(dx, dz);
      if (length < 1e-3) continue;
      const ux = dx / length;
      const uz = dz / length;
      const nx = uz * outward;
      const nz = -ux * outward;

      if (!loweredDoors.length) {
        pushQuad(a.x, a.z, b.x, b.z, bottom, top, nx, nz, outward);
        continue;
      }

      // Project any lowered doors standing along this outline edge into [0, length] intervals.
      const cuts: Array<{ from: number; to: number; maxTop: number }> = [];
      for (const door of loweredDoors) {
        const midX = (door.startX + door.endX) * 0.5;
        const midZ = (door.startZ + door.endZ) * 0.5;
        const perp = Math.abs((midX - a.x) * nx + (midZ - a.z) * nz);
        if (perp > DOOR_EDGE_TOL) continue;
        const p0 = (door.startX - a.x) * ux + (door.startZ - a.z) * uz;
        const p1 = (door.endX - a.x) * ux + (door.endZ - a.z) * uz;
        const from = Math.max(0, Math.min(p0, p1) - DOOR_PAD);
        const to = Math.min(length, Math.max(p0, p1) + DOOR_PAD);
        if (to - from > 0.05) cuts.push({ from, to, maxTop: door.bottom });
      }
      if (!cuts.length) {
        pushQuad(a.x, a.z, b.x, b.z, bottom, top, nx, nz, outward);
        continue;
      }
      cuts.sort((first, second) => first.from - second.from);
      let cursor = 0;
      for (const cut of cuts) {
        if (cut.from > cursor + 1e-3) {
          pushQuad(
            a.x + ux * cursor, a.z + uz * cursor,
            a.x + ux * cut.from, a.z + uz * cut.from,
            bottom, top, nx, nz, outward,
          );
        }
        const spanStart = Math.max(cursor, cut.from);
        if (cut.to > spanStart + 1e-3) {
          pushQuad(
            a.x + ux * spanStart, a.z + uz * spanStart,
            a.x + ux * cut.to, a.z + uz * cut.to,
            bottom, Math.min(top, cut.maxTop), nx, nz, outward,
          );
          cursor = cut.to;
        }
      }
      if (length > cursor + 1e-3) {
        pushQuad(
          a.x + ux * cursor, a.z + uz * cursor,
          b.x, b.z,
          bottom, top, nx, nz, outward,
        );
      }
    }
  }
  if (!positions.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}
