import * as THREE from 'three';
import type { BridgeCollider } from '@/world/roads/bridgeColliders';
import { createBody, type RigidBody } from './rigidBody';
import { box, collider, CATEGORY_ALL, CATEGORY_BUILDINGS } from './types';
import type { PhysicsWorld } from './world';

export interface BridgeLayer {
  setColliders(colliders: readonly BridgeCollider[]): void;
  update(focus: THREE.Vector3): void;
  dispose(): void;
}

/** A body is made for a frame within this of the focus, plus the frame's own reach. */
export const BRIDGE_ADD_RANGE = 140;
/** And dropped past this. The gap keeps a body from churning at the edge. */
export const BRIDGE_DROP_RANGE = 180;
/** How far the focus moves before the layer looks again. */
const REFRESH_METERS = 15;

/** Collision range is independent of camera visibility. Descriptors arrive with the
 * committed road meshes, so a partially built replacement never changes the ground.
 *
 * A central-Stockholm snapshot has about 70 000 frames. Each refresh used to walk all of
 * them through a `hypot`, a `halfExtents.length()` and a string-keyed map lookup: 3 to
 * 30ms every 15m, measured over 70 000 frames. Their centres and reaches are now read into
 * flat arrays once per set of colliders (about 1.5ms), a refresh rejects a frame on one
 * axis before any other arithmetic, and only the frames near enough to want a body are
 * looked up by id: about 0.2ms. A spatial grid was measured too, and cost 12 to 35ms to
 * build, paid again on every commit. */
export function createBridgeLayer(world: PhysicsWorld): BridgeLayer {
  let descriptors: readonly BridgeCollider[] = [];
  let centerX = new Float64Array(0);
  let centerZ = new Float64Array(0);
  let reach = new Float64Array(0);
  const active = new Map<string, { body: RigidBody; index: number }>();
  const lastFocus = new THREE.Vector3(Infinity, 0, Infinity);
  const clear = () => {
    world.removeLayer('bridges');
    active.clear();
  };
  return {
    setColliders(next) {
      if (next === descriptors) return;
      clear();
      descriptors = next;
      centerX = new Float64Array(next.length);
      centerZ = new Float64Array(next.length);
      reach = new Float64Array(next.length);
      for (let index = 0; index < next.length; index += 1) {
        const frame = next[index];
        centerX[index] = frame.position.x;
        centerZ[index] = frame.position.z;
        reach[index] = frame.halfExtents.length();
      }
      lastFocus.set(Infinity, 0, Infinity);
    },
    update(focus) {
      if (Math.hypot(focus.x - lastFocus.x, focus.z - lastFocus.z) < REFRESH_METERS) return;
      lastFocus.copy(focus);
      for (const [id, entry] of active) {
        const limit = BRIDGE_DROP_RANGE + reach[entry.index];
        const dx = centerX[entry.index] - focus.x;
        const dz = centerZ[entry.index] - focus.z;
        if (dx * dx + dz * dz > limit * limit) {
          world.removeBody(entry.body);
          active.delete(id);
        }
      }
      for (let index = 0; index < descriptors.length; index += 1) {
        const limit = BRIDGE_ADD_RANGE + reach[index];
        const dx = centerX[index] - focus.x;
        if (dx > limit || -dx > limit) continue;
        const dz = centerZ[index] - focus.z;
        if (dz > limit || -dz > limit) continue;
        if (dx * dx + dz * dz >= limit * limit) continue;
        const frame = descriptors[index];
        if (active.has(frame.id)) continue;
        const e = frame.halfExtents;
        const body = createBody({
          id: frame.id, type: 'static', position: frame.position, quaternion: frame.quaternion,
          colliders: [collider(box(e.x, e.y, e.z))], friction: 0.8, restitution: 0.02,
          userData: { layer: 'bridges', category: CATEGORY_BUILDINGS, mask: CATEGORY_ALL },
        });
        active.set(frame.id, { body, index });
        world.addBody(body);
      }
    },
    dispose() {
      clear();
      descriptors = [];
      centerX = new Float64Array(0);
      centerZ = new Float64Array(0);
      reach = new Float64Array(0);
    },
  };
}
