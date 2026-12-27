/**
 * What the buildings lay on the ground: one plain volume a skyline cell, drawn into the sun's
 * shadow map and nowhere else.
 *
 * The walls on screen used to cast for themselves, and which walls those are changes as the
 * player moves: only the near tier cast, and it is chosen by whole cells, by the facade
 * distance and by the frame budget, all of which end well inside the shadow map's reach. So
 * a block's shadow came in at once as the player walked up to it, went again behind them, and
 * came and went on the spot when the automatic quality moved. These stand from before a cell
 * is near until long after, whatever its buildings are drawn with, and are built again only
 * when the buildings themselves are others.
 *
 * Only what the sun can leave a building by is in them. The map is drawn from the backs of
 * its casters, so a flat lid is never drawn, and is left out: light let in through it leaves
 * by a far wall, or into the ground.
 */
import * as THREE from 'three';

import type { LocalPoint } from '@/world/types';
import { WALL_SINK } from './buildingSkyline';
import type { PitchedRoofData } from './roofShape';


export interface ShadowBuilding {
  ring: readonly LocalPoint[];
  /** Its open yards, which the sun falls into. */
  yards: readonly (readonly LocalPoint[])[];
  baseY: number;
  /** The lowest ground under any corner. */
  footing: number;
  height: number;
  /** Height above baseY where an elevated part starts; 0 is on the ground. */
  minHeight: number;
  /** How far a flat cap stands over the wall top. */
  capLift: number;
  pitched: Pick<PitchedRoofData, 'positions' | 'bodyFloats' | 'soffits'> | null;
}

export interface BuildingShadowBuild {
  positions: number[];
  index: number[];
}

export const beginBuildingShadows = (): BuildingShadowBuild => ({ positions: [], index: [] });

function doubledArea(ring: readonly LocalPoint[]): number {
  let area = 0;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index];
    const b = ring[(index + 1) % ring.length];
    area += a.x * b.z - b.x * a.z;
  }
  return area;
}

/** Adds one building, every face of it turned out. */
export function addBuildingShadow(out: BuildingShadowBuild, building: ShadowBuilding): void {
  const { ring, yards, baseY, height, pitched } = building;
  if (ring.length < 3 || !(height > 0)) return;
  const { positions, index } = out;
  const minHeight = building.minHeight > 0 ? Math.min(building.minHeight, height - 0.5) : 0;
  const bottom = minHeight > 0 ? baseY + minHeight : Math.min(baseY, building.footing) - WALL_SINK;
  const top = baseY + height + (pitched ? 0 : building.capLift);

  for (const outline of [ring, ...yards]) {
    if (outline.length < 3) continue;
    // A yard's walls face into it.
    const forward = doubledArea(outline) > 0 === (outline === ring);
    const first = positions.length / 3;
    for (const { x, z } of outline) positions.push(x, bottom, z, x, top, z);
    for (let at = 0; at < outline.length; at += 1) {
      const a = first + at * 2;
      const b = first + ((at + 1) % outline.length) * 2;
      if (forward) index.push(a, a + 1, b + 1, a, b + 1, b);
      else index.push(a, b + 1, a + 1, a, b, b + 1);
    }
  }

  if (minHeight > 0) {
    // Its underside, which the sun leaves a skybridge by.
    const triangles = THREE.ShapeUtils.triangulateShape(ring.map(({ x, z }) => new THREE.Vector2(x, z)), []);
    const first = positions.length / 3;
    for (const { x, z } of ring) positions.push(x, bottom, z);
    for (const [i0, i1, i2] of triangles) {
      const [p0, p1, p2] = [ring[i0], ring[i1], ring[i2]];
      const upward = (p2.x - p0.x) * (p1.z - p0.z) - (p2.z - p0.z) * (p1.x - p0.x) > 0;
      index.push(first + i0, first + (upward ? i2 : i1), first + (upward ? i1 : i2));
    }
  }

  if (!pitched) return;
  const roof = positions.length / 3;
  for (let at = 0; at < pitched.bodyFloats; at += 3) {
    positions.push(pitched.positions[at], pitched.positions[at + 1] + baseY, pitched.positions[at + 2]);
  }
  for (let corner = 0; corner + 2 < pitched.bodyFloats / 3; corner += 3) {
    index.push(roof + corner, roof + corner + 1, roof + corner + 2);
    // From below as well, where it hangs out over the walls.
    if (pitched.soffits) index.push(roof + corner, roof + corner + 2, roof + corner + 1);
  }
}

/** The cell's volume, or null where nothing in it stands up. */
export function finishBuildingShadows({ positions, index }: BuildingShadowBuild): THREE.BufferGeometry | null {
  if (!index.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(positions.length / 3 > 65_535 ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
  geometry.computeBoundingSphere();
  return geometry;
}
