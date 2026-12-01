import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { createCrtTelevision } from '@/game/crtTelevision/crtTelevision';
import type { CrtVideo } from '@/game/crtTelevision/crtTelevisionVideo';
import { CATEGORY_ALL, CATEGORY_CAR, CATEGORY_PROPS } from '@/physics/types';
import { createPhysicsWorld, type PhysicsWorld } from '@/physics/world';
import { createBody } from '@/physics/rigidBody';

const run = (world: PhysicsWorld, seconds: number) => {
  for (let step = 0; step < Math.round(seconds * 60); step += 1) world.step(1 / 60);
};
const upright = (quaternion: THREE.Quaternion) => new THREE.Vector3(0, 1, 0).applyQuaternion(quaternion).y;

function fakeVideo(): CrtVideo {
  const video = document.createElement('video');
  return { video, texture: new THREE.VideoTexture(video), dispose: vi.fn() };
}

describe('createCrtTelevision', () => {
  it('collides as a box the size of the model', () => {
    const { body } = createCrtTelevision(fakeVideo());
    expect(body.type).toBe('dynamic');
    expect(body.colliders).toHaveLength(1);
    const { shape } = body.colliders[0];
    expect(shape.kind).toBe('box');
    if (shape.kind !== 'box') return;
    expect(shape.halfExtents.x).toBeCloseTo(0.25);
    expect(shape.halfExtents.y).toBeCloseTo(0.21);
    expect(shape.halfExtents.z).toBeCloseTo(0.225);
  });

  it('is something loose, not a piece of the mapped world', () => {
    const { body } = createCrtTelevision(fakeVideo());
    expect(body.userData.category).toBe(CATEGORY_PROPS);
    expect(body.userData.propId).toBeUndefined();
    expect(body.userData.propKind).toBeUndefined();
  });

  it('place stands it on the ground facing yaw, at rest', () => {
    const tv = createCrtTelevision(fakeVideo());
    tv.body.linearVelocity.set(3, 1, 0);
    tv.body.angularVelocity.set(0, 2, 0);
    tv.body.sleeping = true;
    tv.place(3, 10, 4, 1);
    expect(tv.body.position.x).toBeCloseTo(3);
    expect(tv.body.position.y).toBeCloseTo(10.22);
    expect(tv.body.position.z).toBeCloseTo(4);
    const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(tv.body.quaternion);
    expect(facing.x).toBeCloseTo(Math.sin(1));
    expect(facing.z).toBeCloseTo(Math.cos(1));
    expect(tv.body.linearVelocity.length()).toBe(0);
    expect(tv.body.angularVelocity.length()).toBe(0);
    expect(tv.body.sleeping).toBe(false);
    expect(tv.group.position.distanceTo(tv.body.position)).toBe(0);
  });

  it('sync follows the body', () => {
    const tv = createCrtTelevision(fakeVideo());
    tv.body.position.set(1, 2, 3);
    tv.body.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    tv.sync();
    expect(tv.group.position.toArray()).toEqual([1, 2, 3]);
    expect(tv.group.quaternion.angleTo(tv.body.quaternion)).toBeCloseTo(0);
  });

  it('dispose stops the clip', () => {
    const video = fakeVideo();
    createCrtTelevision(video).dispose();
    expect(video.dispose).toHaveBeenCalled();
  });

  it('stands still where it is put', () => {
    const world = createPhysicsWorld();
    const tv = createCrtTelevision(fakeVideo());
    world.addBody(tv.body);
    tv.place(2, 0, 3, 0.4);
    run(world, 2);
    expect(tv.body.position.y).toBeGreaterThan(0.18);
    expect(tv.body.position.y).toBeLessThan(0.24);
    expect(Math.hypot(tv.body.position.x - 2, tv.body.position.z - 3)).toBeLessThan(0.05);
    expect(upright(tv.body.quaternion)).toBeGreaterThan(0.99);
  });

  // Not the game's sedan, whose hull rides 0.53 m up and clears the 0.43 m set: a body
  // low enough to reach it, to show it is loose and not anchored where it was put.
  it('is knocked away by a low body driven into it', () => {
    const world = createPhysicsWorld();
    const tv = createCrtTelevision(fakeVideo());
    world.addBody(tv.body);
    tv.place(0, 0, 0, 0);
    // A box down to the ground at town speed: 1.8 m wide, 4.4 m long, a tonne and a bit.
    const car = createBody({
      id: 'car',
      mass: 1200,
      colliders: [{ shape: { kind: 'box', halfExtents: new THREE.Vector3(0.9, 0.7, 2.2) }, offset: new THREE.Vector3(), rotation: new THREE.Quaternion() }],
      position: new THREE.Vector3(0, 0.72, -5),
      userData: { category: CATEGORY_CAR, mask: CATEGORY_ALL },
    });
    car.linearVelocity.set(0, 0, 8);
    world.addBody(car);
    run(world, 1.5);
    const moved = Math.hypot(tv.body.position.x, tv.body.position.z);
    expect(moved > 1 || upright(tv.body.quaternion) < 0.7).toBe(true);
  });

  describe('fitsAt', () => {
    const solid = (id: string, half: THREE.Vector3, at: THREE.Vector3) => createBody({
      id,
      type: 'static',
      colliders: [{ shape: { kind: 'box', halfExtents: half }, offset: new THREE.Vector3(), rotation: new THREE.Quaternion() }],
      position: at,
    });

    it('fits on open ground', () => {
      const tv = createCrtTelevision(fakeVideo());
      expect(tv.fitsAt([tv.body], 0, 0, 0, 0, [tv.body])).toBe(true);
    });

    // A single ray along the centre line missed a post standing a hand's width beside it.
    it('does not fit where a lamp post stands off its centre', () => {
      const tv = createCrtTelevision(fakeVideo());
      const post = solid('post', new THREE.Vector3(0.1, 2.3, 0.1), new THREE.Vector3(0.2, 2.3, 0));
      expect(tv.fitsAt([post], 0, 0, 0, 0, [])).toBe(false);
    });

    it('does not fit against a parked car', () => {
      const tv = createCrtTelevision(fakeVideo());
      // Any body counts, cars too: the ray this replaced masked them out.
      const car = solid('car', new THREE.Vector3(0.9, 0.7, 2.2), new THREE.Vector3(1, 0.72, 0));
      car.userData.category = CATEGORY_CAR;
      expect(tv.fitsAt([car], 0, 0, 0, 0, [])).toBe(false);
    });

    it('fits beside a post that is clear of it', () => {
      const tv = createCrtTelevision(fakeVideo());
      const post = solid('post', new THREE.Vector3(0.1, 2.3, 0.1), new THREE.Vector3(1.5, 2.3, 0));
      expect(tv.fitsAt([post], 0, 0, 0, 0, [])).toBe(true);
    });

    it('leaves out the bodies it is told to', () => {
      const tv = createCrtTelevision(fakeVideo());
      const sedan = solid('sedan', new THREE.Vector3(0.9, 0.7, 2.2), new THREE.Vector3(1, 1.25, 0));
      expect(tv.fitsAt([sedan, tv.body], 0, 0, 0, 0, [sedan, tv.body])).toBe(true);
    });
  });
});

