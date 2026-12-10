import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createBroadphase } from '@/physics/broadphase';
import { createBody, updateBodyDerived, type RigidBody } from '@/physics/rigidBody';
import { box, collider, sphere } from '@/physics/types';
import { raycastBody } from '@/physics/raycast';

/**
 * broadphase.ts and raycast.ts had no tests of their own: the vehicle suspension
 * (physics/vehicle.ts) trusts both on every wheel ray, every tick, so a regression in
 * cell dedup or the slab test reads as a car falling through the street.
 */

function bodyAt(id: string, x: number, y: number, z: number, half = 0.5): RigidBody {
  const body = createBody({
    id,
    colliders: [collider(box(half, half, half))],
    position: new THREE.Vector3(x, y, z),
  });
  updateBodyDerived(body);
  return body;
}

describe('createBroadphase', () => {
  it('pairs overlapping movers, and only those', () => {
    const bp = createBroadphase();
    const a = bodyAt('a', 0, 0, 0);
    const near = bodyAt('near', 0.5, 0, 0);
    const far = bodyAt('far', 100, 0, 0);
    const pairs = bp.pairs([a, near, far]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toEqual({ a, b: near });
  });

  it('pairs a mover with indexed statics in its cells, once each', () => {
    const bp = createBroadphase(8);
    // A wide static spans several cells; the mover must still see it exactly once.
    const wide = bodyAt('wide', 0, 0, 0, 12);
    const elsewhere = bodyAt('elsewhere', 200, 0, 200);
    bp.setStatic([wide, elsewhere]);
    const mover = bodyAt('mover', 4, 0, 4);
    expect(bp.pairs([mover])).toEqual([{ a: mover, b: wide }]);
  });

  it('ignores statics whose AABBs do not actually overlap, same cell or not', () => {
    const bp = createBroadphase(8);
    const stat = bodyAt('static', 0, 0, 0, 0.4);
    bp.setStatic([stat]);
    // Same 8m cell, no overlap: the AABB check, not the cell, decides.
    const mover = bodyAt('mover', 2, 0, 2, 0.4);
    expect(bp.pairs([mover])).toHaveLength(0);
  });

  it('re-indexes when the static set changes', () => {
    const bp = createBroadphase();
    const mover = bodyAt('mover', 0, 0, 0);
    bp.setStatic([]);
    expect(bp.pairs([mover])).toHaveLength(0);
    bp.setStatic([bodyAt('s', 0, 0, 0)]);
    expect(bp.pairs([mover])).toHaveLength(1);
    bp.setStatic([]);
    expect(bp.pairs([mover])).toHaveLength(0);
  });

  it('does not pair a mover with itself and reports its cell size', () => {
    const bp = createBroadphase(4);
    expect(bp.cellSize).toBe(4);
    bp.setStatic([]);
    const only = bodyAt('only', 0, 0, 0);
    // No movers, no pairs; a lone mover never pairs with itself.
    expect(bp.pairs([])).toHaveLength(0);
    expect(bp.pairs([only])).toHaveLength(0);
  });
});

describe('raycastBody', () => {
  it('hits a box face head-on at the slab distance, with the face normal', () => {
    const target = bodyAt('box', 0, 0, 5, 1); // face at z=4
    const hit = raycastBody(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1), 100, target);
    expect(hit?.distance).toBeCloseTo(4, 6);
    expect(hit?.point.z).toBeCloseTo(4, 6);
    expect(hit?.normal.z).toBeCloseTo(-1, 6);
    expect(hit?.body).toBe(target);
  });

  it('misses beside the box, behind the origin, and past maxDistance', () => {
    const target = bodyAt('box', 0, 0, 5, 1);
    expect(raycastBody(new THREE.Vector3(5, 0, 0), new THREE.Vector3(0, 0, 1), 100, target)).toBeNull();
    expect(raycastBody(new THREE.Vector3(0, 0, 10), new THREE.Vector3(0, 0, 1), 100, target)).toBeNull();
    expect(raycastBody(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1), 3, target)).toBeNull();
  });

  it('hits a sphere at centre distance minus radius, radially', () => {
    const target = createBody({
      id: 'ball', colliders: [collider(sphere(2))], position: new THREE.Vector3(0, 0, 10),
    });
    updateBodyDerived(target);
    const hit = raycastBody(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1), 100, target);
    expect(hit?.distance).toBeCloseTo(8, 6);
    expect(hit?.normal.z).toBeCloseTo(-1, 6);
  });

  it('hits a rotated box on its rotated face, not its unrotated one', () => {
    const target = createBody({
      id: 'turned',
      colliders: [collider(box(2, 0.5, 0.5))],
      position: new THREE.Vector3(0, 0, 0),
      quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2),
    });
    updateBodyDerived(target);
    // After a quarter turn the long axis lies along z: a ray down +z meets the near
    // end (the former +x face, now facing -z) at z=-2 from that side, x=0 being inside.
    const hit = raycastBody(new THREE.Vector3(0, 0, -10), new THREE.Vector3(0, 0, 1), 100, target);
    expect(hit?.distance).toBeCloseTo(8, 5);
    expect(hit?.normal.z).toBeCloseTo(-1, 5);
  });

  it('returns the nearest hit when a body carries several colliders', () => {
    const target = createBody({
      id: 'two',
      colliders: [
        collider(box(1, 1, 1), new THREE.Vector3(0, 0, 8)),
        collider(box(1, 1, 1), new THREE.Vector3(0, 0, 3)),
      ],
      position: new THREE.Vector3(0, 0, 0),
    });
    updateBodyDerived(target);
    const hit = raycastBody(new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, 1), 100, target);
    expect(hit?.distance).toBeCloseTo(2, 6);
  });

  it('reads a downward wheel ray against the ground box below', () => {
    // The suspension's own use: straight down onto a wide flat collider.
    const ground = createBody({
      id: 'ground',
      type: 'static',
      colliders: [collider(box(50, 0.5, 50))],
      position: new THREE.Vector3(0, -0.5, 0),
    });
    updateBodyDerived(ground);
    const hit = raycastBody(new THREE.Vector3(3, 2, -4), new THREE.Vector3(0, -1, 0), 10, ground);
    expect(hit?.distance).toBeCloseTo(2, 6);
    expect(hit?.normal.y).toBeCloseTo(1, 6);
  });
});
