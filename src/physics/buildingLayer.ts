/**
 * Streams building colliders into the physics world within a radius of the player,
 * reusing descriptors across visibility checks the way `propLayer` reuses props
 * (backlog item 4).
 *
 * Rendering visibility must not control collision: a building the culler has stopped
 * drawing because it is behind the camera can still be the wall a reversing car needs to
 * stop against, so this layer is fed the *full* building set from the current world
 * snapshot, not whatever `threeWorld` currently has instanced.
 *
 * Two things this layer is careful about, mirroring why the prop layer is built the way
 * it is:
 *
 * **Hysteresis.** A building right at the activation radius, with the player idling near
 * the boundary, would otherwise gain and drop its collider every time distance crossed
 * the threshold — a static body added and removed from the broadphase's static index each
 * such frame, which is the one operation in this world that is not cheap (it is a full
 * `broadphase.setStatic` reindex, not a per-body op). A building only *enters* inside
 * `activeRadius` and only *leaves* past the larger `releaseRadius`; the gap between them
 * is the hysteresis band.
 *
 * **Descriptor reuse.** `buildingColliderDescriptor` is pure — same building, same
 * terrain, same answer — so it is computed once per building id and kept for as long as
 * the world snapshot it came from is current, rather than recomputed on every refresh a
 * building cycles active.
 *
 * **Continuity across snapshots.** Every streamed world is a new snapshot of mostly the
 * same buildings. Adopting one used to drop every live body and leave the next update to
 * add them back: a moment with no walls at all around the player, a broadphase reindex
 * for every body twice over, and, if that update was a frame late, a car driving into a
 * building that was not there. A building the new snapshot still has, with the same
 * collider, now keeps its very bodies; one whose collider changed is swapped in place; and
 * the active set is reconciled around the last focus at once.
 */
import * as THREE from 'three';
import {
  buildingColliderBodies,
  buildingColliderDescriptor,
  type BuildingColliderDescriptor,
} from '@/world/buildings/buildingColliders';
import { ringCentroid } from '@/world/geo';
import type { RigidBody } from './rigidBody';
import type { PhysicsWorld } from './world';
import type { TerrainClearance, TerrainIndex } from '@/world/terrain/terrain';
import type { WorldBuilding } from '@/world/types';
import { raycastRoofVolume, roofSurfaceHeight, type RoofVolume } from '@/world/buildings/roofVolumes';

/** How far below a roof's eaves a body's feet may be and still count as up on it: a climb
 * tops out on the eave collider, and the walk bob and the ground snap leave the feet a
 * little under it. Not so far that a body under a low roof is hoisted onto it. */
const ROOF_FOOTING_REACH = 0.3;
import { CATEGORY_ALL, CATEGORY_BUILDINGS } from './types';

interface BuildingLayerOptions {
  /** Radius around the focus point within which a building gains a collider. */
  activeRadius?: number;
  /** Added to `activeRadius` to get the radius past which a building loses its collider —
   * the hysteresis band. Must stay positive or every crossing would flap. */
  releaseMargin?: number;
  /** How far the focus must move before the active set is even reconsidered. */
  refreshDistance?: number;
  category?: number;
  mask?: number;
}

export interface BuildingLayer {
  /** Adopts a new building set and terrain profile — call whenever the world snapshot
   * (a fresh OSM fetch, a streamed tile) changes. A live building still in the new set
   * with the same collider keeps its bodies; one that changed is swapped in place; one
   * that is gone loses them; and the buildings now in range around the last focus get
   * theirs straight away. */
  setWorld(buildings: readonly WorldBuilding[], terrain: readonly TerrainClearance[] | TerrainIndex): void;
  /** Reconciles the active body set against `focus` if it has moved far enough since the
   * last refresh. Cheap otherwise — a single squared-distance check. */
  update(focus: THREE.Vector3): void;
  /**
   * Distance along a ray to the first pitched roof it enters, among the buildings with a
   * live collider, or null. For the camera, whose walls stop at the eaves otherwise: no
   * body is ever made of a roof (see roofVolumes.ts), so nothing else can stand on or
   * bump into one. `direction` must be unit length.
   */
  raycastRoofs(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number): number | null;
  /**
   * Height of the pitched roof surface a body with its feet at `feetY` stands on over
   * `(x, z)`, or null when it is not up on one. Up on one means at roof level already
   * (within ROOF_FOOTING_REACH below the eaves), so walking past a house at street level
   * never hoists anything onto its roof. The collider's top is the eaves, so without this a
   * pill that climbed a house stood waist-deep in its roof.
   */
  roofSurfaceAt(x: number, z: number, feetY: number): number | null;
  /** How many buildings currently have a live collider. */
  activeBuildingCount(): number;
  /** How many static bodies are currently in the physics world for this layer. */
  activeBodyCount(): number;
  dispose(): void;
}

const BUILDING_LAYER = 'buildings';

/** Whether two descriptors make the same bodies and the same roof. Both come out of the
 * same pure function, so the same footprint on the same ground compares exactly equal. */
function sameCollider(a: BuildingColliderDescriptor, b: BuildingColliderDescriptor): boolean {
  if (a.kind !== b.kind || a.boxes.length !== b.boxes.length) return false;
  for (let index = 0; index < a.boxes.length; index += 1) {
    const p = a.boxes[index];
    const q = b.boxes[index];
    if (p.position.x !== q.position.x || p.position.z !== q.position.z || p.y !== q.y || p.yaw !== q.yaw
      || p.halfWidth !== q.halfWidth || p.halfHeight !== q.halfHeight || p.halfDepth !== q.halfDepth) return false;
  }
  if (!a.roof || !b.roof) return a.roof === b.roof;
  const r = a.roof;
  const t = b.roof;
  return r.centerX === t.centerX && r.centerZ === t.centerZ && r.alongX === t.alongX && r.alongZ === t.alongZ
    && r.halfLong === t.halfLong && r.halfSpan === t.halfSpan && r.baseY === t.baseY && r.height === t.height
    && r.block?.walls[0].party.join() === t.block?.walls[0].party.join();
}

export function createBuildingLayer(world: PhysicsWorld, options: BuildingLayerOptions = {}): BuildingLayer {
  const activeRadius = options.activeRadius ?? 140;
  const releaseRadius = activeRadius + Math.max(1, options.releaseMargin ?? 40);
  const refreshDistance = options.refreshDistance ?? 25;
  const category = options.category ?? CATEGORY_BUILDINGS;
  const mask = options.mask ?? CATEGORY_ALL;

  let terrain: readonly TerrainClearance[] | TerrainIndex = [];
  /** The snapshot's buildings, one per id (tile-seam copies share one), each with its
   * centroid: worked out once per snapshot rather than on every refresh, which walks
   * every building in it. */
  let entries: Array<{ building: WorldBuilding; x: number; z: number }> = [];
  // Descriptor cache: keyed by building id, kept across refreshes so a building cycling
  // in and out of range never pays for `buildingColliderDescriptor` twice. `null` is a
  // cached negative — a footprint too degenerate to collide with — cached the same way so
  // it, too, is not recomputed on every pass.
  const descriptors = new Map<string, BuildingColliderDescriptor | null>();
  const active = new Map<string, RigidBody[]>();
  /** The pitched roofs over the active buildings, kept beside their bodies rather than as
   * bodies: see raycastRoofs. */
  const activeRoofs = new Map<string, RoofVolume>();
  const lastFocus = new THREE.Vector3(Infinity, 0, Infinity);
  let bodyCount = 0;
  let disposed = false;

  const descriptorFor = (building: WorldBuilding): BuildingColliderDescriptor | null => {
    const cached = descriptors.get(building.id);
    if (cached !== undefined) return cached;
    const computed = buildingColliderDescriptor(building, terrain);
    descriptors.set(building.id, computed);
    return computed;
  };

  const activate = (building: WorldBuilding): void => {
    if (active.has(building.id)) return;
    const descriptor = descriptorFor(building);
    if (!descriptor) return;
    addBodies(building.id, descriptor);
  };

  const addBodies = (id: string, descriptor: BuildingColliderDescriptor): void => {
    const bodies = buildingColliderBodies(descriptor, category, mask);
    for (const body of bodies) world.addBody(body);
    active.set(id, bodies);
    if (descriptor.roof) activeRoofs.set(id, descriptor.roof);
    bodyCount += bodies.length;
  };

  const deactivate = (id: string): void => {
    const bodies = active.get(id);
    if (!bodies) return;
    for (const body of bodies) world.removeBody(body);
    active.delete(id);
    activeRoofs.delete(id);
    bodyCount -= bodies.length;
  };

  const refresh = (focus: THREE.Vector3): void => {
    const activeSq = activeRadius * activeRadius;
    const releaseSq = releaseRadius * releaseRadius;
    for (const { building, x, z } of entries) {
      const dx = x - focus.x;
      const dz = z - focus.z;
      const distSq = dx * dx + dz * dz;
      const isActive = active.has(building.id);
      if (!isActive && distSq <= activeSq) activate(building);
      else if (isActive && distSq > releaseSq) deactivate(building.id);
    }
  };

  return {
    setWorld(newBuildings, newTerrain) {
      if (disposed) return;
      terrain = newTerrain;
      // Tile-seam copies of the same building share an id; only the first one is kept, so
      // a duplicate can never gain a second set of bodies.
      const byId = new Map<string, WorldBuilding>();
      entries = [];
      for (const building of newBuildings) {
        // A building housing a place is made solid by the place, wall by wall round its
        // door (game/places); a box here would be a wall across the doorway.
        if (building.place || byId.has(building.id)) continue;
        byId.set(building.id, building);
        const outer = building.rings[0];
        if (!outer || outer.length < 3) continue;
        const centroid = ringCentroid(outer);
        entries.push({ building, x: centroid.x, z: centroid.z });
      }
      const previous = new Map(descriptors);
      descriptors.clear();
      for (const id of [...active.keys()]) {
        const building = byId.get(id);
        // Gone from the snapshot: nothing is left to collide with.
        if (!building) {
          deactivate(id);
          continue;
        }
        const next = descriptorFor(building);
        const kept = previous.get(id);
        if (next && kept && sameCollider(kept, next)) {
          descriptors.set(id, kept);
          continue;
        }
        deactivate(id);
        if (next) addBodies(id, next);
      }
      // The newcomers around the player get their walls now, not on the next move.
      if (Number.isFinite(lastFocus.x)) refresh(lastFocus);
    },
    update(focus) {
      if (disposed) return;
      if (lastFocus.distanceToSquared(focus) < refreshDistance * refreshDistance) return;
      lastFocus.copy(focus);
      refresh(focus);
    },
    raycastRoofs(origin, direction, maxDistance) {
      let best: number | null = null;
      for (const roof of activeRoofs.values()) {
        const hit = raycastRoofVolume(roof, origin, direction, best ?? maxDistance);
        if (hit !== null && (best === null || hit < best)) best = hit;
      }
      return best;
    },
    roofSurfaceAt(x, z, feetY) {
      let best: number | null = null;
      for (const roof of activeRoofs.values()) {
        if (feetY < roof.baseY - ROOF_FOOTING_REACH) continue;
        const surface = roofSurfaceHeight(roof, x, z);
        if (surface !== null && (best === null || surface > best)) best = surface;
      }
      return best;
    },
    activeBuildingCount: () => active.size,
    activeBodyCount: () => bodyCount,
    dispose() {
      if (disposed) return;
      disposed = true;
      world.removeLayer(BUILDING_LAYER);
      active.clear();
      activeRoofs.clear();
      descriptors.clear();
      bodyCount = 0;
    },
  };
}
