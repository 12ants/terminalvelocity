import { describe, expect, it } from 'vitest';
import { createPeerBodies } from '@/game/multiplayer/peerBodies';
import type { PeerSolid } from '@/game/multiplayer/remoteAvatars';
import { CATEGORY_ALL, CATEGORY_CAR, CATEGORY_TRAINS, categoriesInteract } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';

const solid = (over: Partial<PeerSolid> = {}): PeerSolid => ({
  id: 'p1', peer: 'p1', walker: true, x: 0, y: 0, z: 0, h: 0, p: 0, l: 0, w: 0.6, hgt: 1.7, len: 0.6, ...over,
});

describe('peerBodies', () => {
  it('gives each solid a carried body where it is drawn, and takes it out when it goes', () => {
    const physics = createPhysicsWorld();
    const peers = createPeerBodies(physics);
    peers.update([solid({ x: 4, z: 7 })], 1 / 60);
    const [body] = peers.bodies();
    expect(body.position.x).toBe(4);
    expect(body.position.z).toBe(7);
    expect(body.userData).toMatchObject({ carried: true, category: CATEGORY_TRAINS, peerId: 'p1' });
    expect(physics.bodies()).toContain(body);
    peers.update([], 1 / 60);
    expect(peers.bodies()).toHaveLength(0);
    expect(physics.bodies()).not.toContain(body);
  });

  it('derives the velocity from the move, and none for a jump', () => {
    const peers = createPeerBodies(createPhysicsWorld());
    peers.update([solid()], 1 / 60);
    peers.update([solid({ x: 0.1 })], 1 / 10);
    expect(peers.bodies()[0].linearVelocity.x).toBeCloseTo(1);
    peers.update([solid({ x: 300 })], 1 / 10);
    expect(peers.bodies()[0].linearVelocity.length()).toBe(0);
  });

  it('makes a vehicle an obstacle that cannot be shot at, and a new shape a new body', () => {
    const physics = createPhysicsWorld();
    const peers = createPeerBodies(physics);
    peers.update([solid({ walker: false, w: 1.8, hgt: 1.4, len: 4.2 })], 1 / 60);
    const car = peers.bodies()[0];
    expect(car.userData.peerId).toBeUndefined();
    // A shot at it is a shot at the vehicle, which its owner's page takes off its health.
    expect(car.userData.peerVehicle).toBe('p1');
    peers.update([solid({ walker: false, w: 2.55, hgt: 3.2, len: 12 })], 1 / 60);
    expect(peers.bodies()).toHaveLength(1);
    expect(peers.bodies()[0]).not.toBe(car);
    expect(physics.bodies()).not.toContain(car);
  });

  it('lets a car pass through a walker, whose own page reckons the run-over, but not a car', () => {
    const peers = createPeerBodies(createPhysicsWorld());
    peers.update([solid(), solid({ id: 'p2', peer: 'p2', walker: false, w: 1.8, hgt: 1.4, len: 4.2 })], 1 / 60);
    const [walker, car] = peers.bodies();
    const myCar = { category: CATEGORY_CAR, mask: CATEGORY_ALL };
    expect(categoriesInteract(walker.userData, myCar)).toBe(false);
    expect(categoriesInteract(car.userData, myCar)).toBe(true);
  });

  it('keeps a peer’s walker and its parked vehicle apart', () => {
    const peers = createPeerBodies(createPhysicsWorld());
    peers.update([solid(), solid({ id: 'p1:parked', walker: false, w: 1.8, hgt: 1.4, len: 4.2 })], 1 / 60);
    expect(peers.bodies()).toHaveLength(2);
  });
});
