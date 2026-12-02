/**
 * Footprint-to-collider descriptors for backlog item 4 (building collision frames): the
 * boxes `footprintBoxes.ts` covers a footprint with, each extruded to the building's
 * height on the shared surface model (`footprintGround`), so a collider's base agrees with
 * whatever the car and the walker are actually standing on there.
 *
 * This module is pure geometry, no physics primitives, so the shapes are testable without
 * the physics engine or a WebGL context. `buildingColliderBodies` (bottom) is the one
 * function that reaches into `src/physics` to turn a descriptor into actual bodies for
 * the streaming layer.
 */
import * as THREE from 'three';
import { ringCentroid } from '@/world/geo';
import type { LocalPoint, WorldBuilding } from '@/world/types';
import { footprintGround, type TerrainClearance, type TerrainIndex } from '@/world/terrain/terrain';
import { roofVolumeFor, type RoofVolume } from './roofVolumes';
import { coverFootprint, type FootprintCover } from './footprintBoxes';
import { box, collider, type Collider } from '@/physics/types';
import { createBody, type RigidBody } from '@/physics/rigidBody';

interface ColliderBoxSpec {
  /** World-space centre. */
  position: LocalPoint;
  /** Elevation of the box's own centre (already includes half-height). */
  y: number;
  /** Rotation about the vertical axis, radians. */
  yaw: number;
  halfWidth: number;
  halfHeight: number;
  halfDepth: number;
}

export interface BuildingColliderDescriptor {
  /** The building's own stable id — carried through so a streaming layer can dedupe
   * tile-seam copies and a debug view can trace a contact back to its source. */
  buildingId: string;
  /** How the footprint is covered: one box, rectangles tiling a square footprint, or walls
   * behind each facade round a core (see footprintBoxes.ts). Every kind is solid, its top
   * the eaves. */
  kind: FootprintCover['kind'];
  boxes: ColliderBoxSpec[];
  /** The pitched roof standing above `boxes`, for the camera only: no body is made of it
   * (see roofVolumes.ts). Null when the roof is flat. */
  roof: RoofVolume | null;
}

/** A footprint's cover, by building id, with a hash of the outline it was worked out for.
 * Every streamed snapshot is new objects for mostly the same buildings, and the building
 * layer works out each active building's descriptor again to see whether it changed: from
 * scratch that is a few tenths of a millisecond for a crooked footprint, hundreds of them
 * at once. The hash is what tells the same footprint from a new one under the same id. */
const covers = new Map<string, { signature: number; cover: FootprintCover }>();
/** Ids remembered, a few times the buildings in a city snapshot, so a long drive does not
 * grow it without end. Past it the longest-unused goes, one at a time: clearing it whole
 * would have every active building worked out again in the same frame. */
const MAX_REMEMBERED_COVERS = 40_000;

function outlineSignature(rings: readonly LocalPoint[][]): number {
  let hash = 2166136261;
  for (const ring of rings) {
    hash = Math.imul(hash ^ ring.length, 16777619);
    for (const point of ring) {
      hash = Math.imul(hash ^ Math.round(point.x * 1000), 16777619);
      hash = Math.imul(hash ^ Math.round(point.z * 1000), 16777619);
    }
  }
  return hash >>> 0;
}

function coverFor(building: WorldBuilding): FootprintCover {
  const signature = outlineSignature(building.rings);
  const known = covers.get(building.id);
  // Deleted and set again either way, so the Map's insertion order is the order of use.
  covers.delete(building.id);
  const cover = known && known.signature === signature ? known.cover : coverFootprint(building.rings);
  if (covers.size >= MAX_REMEMBERED_COVERS) covers.delete(covers.keys().next().value!);
  covers.set(building.id, { signature, cover });
  return cover;
}

/**
 * Builds the collider descriptor for one building. Pure function of the building's rings
 * and height plus the terrain profile used for its base elevation — same building, same
 * terrain, same descriptor, which is what lets a streaming layer cache these by id and
 * never recompute the geometry on a visibility check (see `src/physics/buildingLayer.ts`).
 */
export function buildingColliderDescriptor(
  building: WorldBuilding,
  terrain: readonly TerrainClearance[] | TerrainIndex,
): BuildingColliderDescriptor | null {
  const outer = building.rings[0];
  if (!outer || outer.length < 3) return null;
  const height = Math.max(building.height, 0.5);

  // Base elevation from the shared surface model, sampled at the footprint's own
  // centroid — not (0,0) or a corner, which on sloped terrain would sit a whole edge of
  // the building either floating above or buried under the ground it's drawn on. The
  // boxes reach on down to the lowest corner, where the drawn plinth does: a gap under a
  // downhill wall is a gap a walker or a car goes through.
  const { base: baseY, low } = footprintGround(outer, ringCentroid(outer), terrain);
  const cover = coverFor(building);
  if (cover.boxes.length === 0) return null;
  const top = baseY + height;
  const minHeight = typeof building.minHeight === 'number' && Number.isFinite(building.minHeight) && building.minHeight > 0
    ? Math.min(building.minHeight, height - 0.5)
    : 0;
  // Grounded parts reach down to the lowest corner (where the plinth sits); elevated parts
  // (skybridges, overhangs) start cleanly at baseY + minHeight so players and vehicles pass
  // underneath them.
  const bottom = minHeight > 0 ? baseY + minHeight : low;
  return {
    buildingId: building.id,
    kind: cover.kind,
    roof: roofVolumeFor(building, baseY),
    boxes: cover.boxes.map((plan) => ({
      position: plan.center,
      y: (bottom + top) / 2,
      yaw: plan.yaw,
      halfWidth: plan.halfWidth,
      halfHeight: Math.max(0.25, (top - bottom) / 2),
      halfDepth: plan.halfDepth,
    })),
  };
}

/** Whether `point` is over one of the descriptor's boxes, so standing there is standing on it. */
export function descriptorCovers(descriptor: BuildingColliderDescriptor, point: LocalPoint): boolean {
  return descriptor.boxes.some((spec) => {
    const cos = Math.cos(spec.yaw);
    const sin = Math.sin(spec.yaw);
    const dx = point.x - spec.position.x;
    const dz = point.z - spec.position.z;
    return Math.abs(dx * cos + dz * sin) <= spec.halfWidth && Math.abs(-dx * sin + dz * cos) <= spec.halfDepth;
  });
}

const _up = new THREE.Vector3(0, 1, 0);

/**
 * Turns a descriptor into the static rigid bodies the physics world actually solves
 * against. One body per box: a courtyard building's dozen walls each get their own body
 * rather than one compound body, which keeps the broadphase's per-cell bucket
 * counts sane (a compound body's AABB spans the whole courtyard, which would put it in
 * every cell the courtyard covers even though most of that area is empty air).
 */
export function buildingColliderBodies(
  descriptor: BuildingColliderDescriptor,
  category: number,
  mask: number,
): RigidBody[] {
  return descriptor.boxes.map((spec, index) => {
    // `spec.yaw` follows the atan2(dz, dx) convention used everywhere a building's
    // facades are drawn: it's the angle whose (cos, sin) is the box's local-x direction
    // in world xz. THREE's Y-axis rotation instead sends local x to (cos, -sin) for a
    // positive angle, so the sign has to be flipped here to keep the collider's box
    // pointed the same way as the facade it's meant to outline.
    const quaternion = new THREE.Quaternion().setFromAxisAngle(_up, -spec.yaw);
    const colliders: Collider[] = [collider(box(spec.halfWidth, spec.halfHeight, spec.halfDepth))];
    return createBody({
      id: `building:${descriptor.buildingId}:${index}`,
      type: 'static',
      position: new THREE.Vector3(spec.position.x, spec.y, spec.position.z),
      quaternion,
      colliders,
      userData: {
        layer: 'buildings',
        buildingId: descriptor.buildingId,
        category,
        mask,
        // Building edges are climbable by the pill (task 3's "climb-marked-surfaces").
        climbable: true,
      },
    });
  });
}
