/**
 * A vehicle running into the walker: another player's car (a carried stand-in, peerBodies.ts),
 * a runaway spawned car, a train. The walker's own page reckons it, since that is where the
 * walker is a body in the vehicle's way; a peer's car passes through the stand-in of this
 * walker on the driver's page and hurts nobody there.
 *
 * Found the way combat's runOver finds enemies: a probe body stood where the walker is, tested
 * against each fast mover. The probe is wider than the walker, since the character
 * controller pushes the walker out of a solid before this runs and a strict test would only
 * ever see them touching.
 */
import * as THREE from 'three';
import { collideBodies, type Manifold } from '@/physics/collision';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { box, bodyCategory, CATEGORY_BUS, CATEGORY_CAR, CATEGORY_TRAINS, collider } from '@/physics/types';
import { createCooldowns, STRIKE, strikeDamage } from './crashDamage';

const MOVERS = CATEGORY_CAR | CATEGORY_BUS | CATEGORY_TRAINS;
/** Half the probe's width: the walker's 0.3 m and a margin for being pushed clear first. */
const PROBE_HALF_WIDTH = 0.6;
/** From the knees up. Standing on the roof of a moving car is being carried, not struck. */
const PROBE_BOTTOM = 0.4;
const PROBE_TOP = 1.7;

export interface WalkerStrike {
  body: RigidBody;
  /** Speed the vehicle closed on the walker at, m/s. */
  speed: number;
  damage: number;
}

export interface WalkerStrikes {
  /**
   * The vehicles among `bodies` that ran into a walker whose feet are at `feet`, at `now`
   * (seconds, the simulation's clock), each counted at most once in STRIKE.cooldown.
   * `ignore` is the walker's own body.
   */
  check(feet: THREE.Vector3, bodies: Iterable<RigidBody>, now: number, ignore?: RigidBody | null): WalkerStrike[];
  clear(): void;
}

export function createWalkerStrikes(): WalkerStrikes {
  const half = (PROBE_TOP - PROBE_BOTTOM) / 2;
  const probe = createBody({
    id: 'combat:walker-probe',
    colliders: [collider(box(PROBE_HALF_WIDTH, half, PROBE_HALF_WIDTH), new THREE.Vector3(0, PROBE_BOTTOM + half, 0))],
    neverSleep: true,
  });
  probe.type = 'dynamic';
  const contacts: Manifold[] = [];
  const cooldowns = createCooldowns();
  const toward = new THREE.Vector3();

  return {
    check(feet, bodies, now, ignore) {
      const strikes: WalkerStrike[] = [];
      let placed = false;
      for (const body of bodies) {
        if (body === ignore || body.type !== 'dynamic') continue;
        if ((bodyCategory(body.userData) & MOVERS) === 0) continue;
        // Peer walkers ride the trains' category too; a person walking into you is no crash.
        if (typeof body.userData.peerId === 'string') continue;
        const velocity = body.linearVelocity;
        if (velocity.x * velocity.x + velocity.z * velocity.z < STRIKE.safeSpeed * STRIKE.safeSpeed) continue;
        if (!placed) {
          probe.position.copy(feet);
          updateBodyDerived(probe);
          placed = true;
        }
        if (!aabbsOverlap(probe, body)) continue;
        contacts.length = 0;
        collideBodies(probe, body, contacts);
        // How fast it was coming at the walker, not how fast it was going: a bus or a train
        // sliding past with a flank against them is a brush, not a hit. Along the contact
        // normal (probe toward the vehicle), which is the flank's for a brush and the nose's
        // for a hit; measured from the vehicle's centre instead, a walker beside a train's
        // nose was ten metres ahead of it and read as struck head-on.
        let speed = 0;
        for (const manifold of contacts) {
          if (!manifold.points.some((point) => point.penetration > 0)) continue;
          const normal = manifold.a === probe ? manifold.normal : toward.copy(manifold.normal).negate();
          speed = Math.max(speed, -(velocity.x * normal.x + velocity.y * normal.y + velocity.z * normal.z));
        }
        const damage = strikeDamage(speed);
        if (damage <= 0) continue;
        if (!cooldowns.take(body.id, now, STRIKE.cooldown)) continue;
        strikes.push({ body, speed, damage });
      }
      return strikes;
    },
    clear() {
      cooldowns.clear();
    },
  };
}

function aabbsOverlap(a: RigidBody, b: RigidBody): boolean {
  return a.aabb.min.x <= b.aabb.max.x && a.aabb.max.x >= b.aabb.min.x
    && a.aabb.min.y <= b.aabb.max.y && a.aabb.max.y >= b.aabb.min.y
    && a.aabb.min.z <= b.aabb.max.z && a.aabb.max.z >= b.aabb.min.z;
}
