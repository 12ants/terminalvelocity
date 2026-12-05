import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createWalkerStrikes } from '@/game/combat/walkerStrikes';
import { createBody, type RigidBody } from '@/physics/rigidBody';
import { box, CATEGORY_CAR, CATEGORY_TRAINS, collider } from '@/physics/types';

/** A car-sized body standing over (x, z), going `vx`, `vz`. */
function car(x: number, z: number, vx: number, vz: number, userData: Record<string, unknown> = {}): RigidBody {
  const body = createBody({
    id: `car-${x}-${z}`,
    mass: 1250,
    colliders: [collider(box(0.9, 0.7, 2.1), new THREE.Vector3(0, 0.7, 0))],
    position: new THREE.Vector3(x, 0, z),
    userData: { category: CATEGORY_CAR, ...userData },
  });
  body.linearVelocity.set(vx, 0, vz);
  return body;
}

const feet = new THREE.Vector3(0, 0, 0);

describe('walker strikes', () => {
  it('hurts a walker a fast car runs into, once in its cooldown', () => {
    const strikes = createWalkerStrikes();
    // Its nose just short of the walker, which the character controller pushed clear.
    const hitter = car(0, -2.6, 0, 18);
    const first = strikes.check(feet, [hitter], 10);
    expect(first).toHaveLength(1);
    expect(first[0].speed).toBeCloseTo(18);
    expect(first[0].damage).toBeGreaterThan(80);
    expect(strikes.check(feet, [hitter], 10.2)).toHaveLength(0);
    expect(strikes.check(feet, [hitter], 11.5)).toHaveLength(1);
  });

  it('lets a slow car nudge them', () => {
    expect(createWalkerStrikes().check(feet, [car(0, -2.6, 0, 3)], 0)).toHaveLength(0);
  });

  it('does not count a car going by alongside as a hit', () => {
    // Beside the walker, going past them rather than at them.
    expect(createWalkerStrikes().check(feet, [car(1.4, 0, 0, 20)], 0)).toHaveLength(0);
  });

  it('does not count a long train going by a walker beside its nose', () => {
    const train = createBody({
      id: 'train',
      mass: 40000,
      colliders: [collider(box(1.5, 1.9, 10), new THREE.Vector3(0, 1.9, 0))],
      // Its flank 0.3 m off the walker's side, its nose just level with them.
      position: new THREE.Vector3(1.8, 0, -9.5),
      userData: { category: CATEGORY_TRAINS, carried: true },
    });
    train.linearVelocity.set(0, 0, 15);
    expect(createWalkerStrikes().check(feet, [train], 0)).toHaveLength(0);
  });

  it('ignores a car out of reach, and another walker', () => {
    const strikes = createWalkerStrikes();
    expect(strikes.check(feet, [car(0, -8, 0, 20)], 0)).toHaveLength(0);
    const runner = car(0, -2.6, 0, 18, { category: CATEGORY_TRAINS, peerId: 'p2' });
    expect(strikes.check(feet, [runner], 0)).toHaveLength(0);
  });

  it('counts another player\'s car, a carried stand-in in the trains\' category', () => {
    const peerCar = car(0, -2.6, 0, 15, { category: CATEGORY_TRAINS, carried: true, peerVehicle: 'p2' });
    expect(createWalkerStrikes().check(feet, [peerCar], 0)).toHaveLength(1);
  });

  it('does not count a car the walker stands on top of', () => {
    const under = car(0, 0, 0, 15);
    const onRoof = new THREE.Vector3(0, 1.4, 0);
    expect(createWalkerStrikes().check(onRoof, [under], 0)).toHaveLength(0);
  });
});
