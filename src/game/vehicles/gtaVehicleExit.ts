import * as THREE from 'three';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { box, collider, aabbOverlaps } from '@/physics/types';
import { collideBodies } from '@/physics/collision';

const probe = createBody({ id: 'vehicle-exit-probe', colliders: [collider(box(0.32, 0.82, 0.32), new THREE.Vector3(0, 0.85, 0))] });

/** Exit placement must also clear dynamic vehicles, which the walking wall probe skips. */
export function isVehicleExitClear(bodies: readonly RigidBody[], point: THREE.Vector3, ignore?: RigidBody | null): boolean {
  probe.position.copy(point);
  updateBodyDerived(probe);
  for (const body of bodies) {
    if (body === ignore || body.aabb.max.y <= point.y + 0.03 || !aabbOverlaps(probe.aabb, body.aabb)) continue;
    const contacts: Parameters<typeof collideBodies>[2] = [];
    collideBodies(probe, body, contacts);
    if (contacts.some((contact) => contact.points.some((entry) => entry.penetration > 0.015))) return false;
  }
  return true;
}
