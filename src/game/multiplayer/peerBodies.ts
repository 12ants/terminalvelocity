/**
 * Other players are solid: each page gives the peers it draws a physics body, carried to
 * where they are drawn, and its own car, walker and props meet them as they meet a train.
 * Every page owns its own vehicle and body, so there is no shared simulation to agree on:
 * what each page does with a peer is only what that page feels of it.
 *
 * The bodies follow trainBodies.ts. They are dynamic, so what runs into one feels a real
 * mass, but their pose is overwritten every frame and their velocity is the movement that
 * implies. They sit in CATEGORY_TRAINS: the walker's movement already resolves against
 * that as against a wall, and cars collide with it.
 */
import * as THREE from 'three';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { box, CATEGORY_ALL, CATEGORY_BUILDINGS, CATEGORY_TRAINS, collider } from '@/physics/types';
import type { PhysicsWorld } from '@/physics/world';
import type { PeerSolid } from './remoteAvatars';

/** A box resting on the ground fights the solver every tick; this much clear of it, with
 * the suspension's travel to spare. */
const LIFT = 0.3;
/** A solid moved further than this in a frame has been handed a new position (a peer
 * teleported, or a vehicle switched): it gets no velocity for the move, or it would fling
 * whatever it met. */
const TELEPORT = 10;
/** Kilograms: a driven car, a walker, and what an unmodelled ride (a bus) weighs. */
const MASS_VEHICLE = 1_500;
const MASS_WALKER = 80;
const MASS_HEAVY = 12_000;

interface Held {
  body: RigidBody;
  size: string;
  previous: THREE.Vector3;
}

export interface PeerBodies {
  /** Puts a body on each solid, `dt` seconds after the last call, and removes the rest. */
  update(solids: readonly PeerSolid[], dt: number): void;
  bodies(): RigidBody[];
  dispose(): void;
}

function massOf(solid: PeerSolid): number {
  if (solid.walker) return MASS_WALKER;
  return solid.len > 8 ? MASS_HEAVY : MASS_VEHICLE;
}

export function createPeerBodies(physics: PhysicsWorld): PeerBodies {
  const held = new Map<string, Held>();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const seen = new Set<string>();

  const drop = (id: string) => {
    const entry = held.get(id);
    if (!entry) return;
    physics.removeBody(entry.body);
    held.delete(id);
  };

  return {
    update(solids, dt) {
      seen.clear();
      for (const solid of solids) {
        seen.add(solid.id);
        const size = `${solid.w}x${solid.hgt}x${solid.len}`;
        let entry = held.get(solid.id);
        // A peer who swaps a sedan for a bus is a different shape: a new body, not a resized one.
        if (entry && entry.size !== size) {
          drop(solid.id);
          entry = undefined;
        }
        const raised = solid.hgt - LIFT;
        if (!entry) {
          const body = createBody({
            id: `peer:${solid.id}`,
            mass: massOf(solid),
            position: new THREE.Vector3(solid.x, solid.y + LIFT, solid.z),
            colliders: [collider(box(solid.w / 2, raised / 2, solid.len / 2), new THREE.Vector3(0, raised / 2, 0))],
            friction: 0.6,
            restitution: 0.05,
            neverSleep: true,
            userData: {
              kind: 'peer',
              carried: true,
              category: CATEGORY_TRAINS,
              // Not buildings, as the bus and the trains: a carried body fighting a wall's
              // static frame is what destabilised the solver.
              mask: CATEGORY_ALL & ~CATEGORY_BUILDINGS,
              // Only a walker takes a shot to the body: a vehicle is an obstacle, so a driver
              // cannot be hurt by someone it has no way to shoot back at.
              ...(solid.walker ? { peerId: solid.peer } : {}),
            },
          });
          physics.addBody(body);
          entry = { body, size, previous: body.position.clone() };
          held.set(solid.id, entry);
        }
        const { body, previous } = entry;
        const x = solid.x;
        const y = solid.y + LIFT;
        const z = solid.z;
        const moved = Math.hypot(x - previous.x, z - previous.z);
        if (moved > TELEPORT || !(dt > 0)) body.linearVelocity.set(0, 0, 0);
        else body.linearVelocity.set((x - previous.x) / dt, (y - previous.y) / dt, (z - previous.z) / dt);
        body.position.set(x, y, z);
        euler.set(solid.p, solid.h, solid.l, 'YXZ');
        body.quaternion.setFromEuler(euler);
        previous.set(x, y, z);
        updateBodyDerived(body);
      }
      for (const id of [...held.keys()]) if (!seen.has(id)) drop(id);
    },
    bodies: () => [...held.values()].map((entry) => entry.body),
    dispose() {
      for (const id of [...held.keys()]) drop(id);
    },
  };
}
