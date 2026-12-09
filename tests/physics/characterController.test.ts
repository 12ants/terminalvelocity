import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPhysicsWorld } from '@/physics/world';
import { createBody } from '@/physics/rigidBody';
import { box, collider, CATEGORY_BUILDINGS, CATEGORY_CAR, CATEGORY_PROPS } from '@/physics/types';
import { resolveCharacterMovement, resolveCharacterSupport } from '@/physics/characterController';

const MASK = CATEGORY_BUILDINGS | CATEGORY_PROPS;

/** A 10 m wall whose near face is at z = 1, and nothing marking it climbable: a lamp post or
 * a shed is as unmarked as this. */
function wallWorld(yaw = 0) {
  const world = createPhysicsWorld();
  world.addBody(createBody({
    id: 'wall', type: 'static', position: new THREE.Vector3(0, 5, 6),
    quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
    colliders: [collider(box(5, 5, 5))],
    userData: { category: CATEGORY_PROPS },
  }));
  return world;
}

describe('the character controller\'s climb option', () => {
  it('blocks an unmarked wall for an ordinary climb, as before', () => {
    const result = resolveCharacterMovement(wallWorld(), 0, 0, 0.8, 0.42, 0.42, MASK, 0.85, true);
    expect(result.climbTop).toBeNull();
    expect(result.z).toBeLessThanOrEqual(1 - 0.42 + 1e-3);
  });

  it('climbs a marked surface with \'marked\', and holds the climber against its face too', () => {
    const world = createPhysicsWorld();
    world.addBody(createBody({
      id: 'building', type: 'static', position: new THREE.Vector3(0, 5, 6),
      colliders: [collider(box(5, 5, 5))],
      userData: { category: CATEGORY_BUILDINGS, climbable: true },
    }));
    // Pushed well into it, as a walker's pace carries it past the face in one tick.
    const result = resolveCharacterMovement(world, 0, 0, 1.2, 0.42, 0.85, MASK, 0.85, true);
    expect(result.climbTop).toBeCloseTo(10);
    expect(result.z).toBeLessThanOrEqual(1 - 0.42 + 1e-3);
    // And over a climb's worth of ticks it never gets further in.
    let z = 0;
    for (let y = 0; y < 9; y += 0.05) {
      z = resolveCharacterMovement(world, y, 0, z + 0.05, 0.42, 0.85, MASK, 0.85, true).z;
      expect(z).toBeLessThanOrEqual(1 - 0.42 + 1e-3);
    }
  });

  it('climbs any blocking surface with \'any\', and still holds the climber against its face', () => {
    const result = resolveCharacterMovement(wallWorld(), 0, 0, 0.8, 0.42, 0.42, MASK, 0.85, true, 'any');
    expect(result.climbTop).toBeCloseTo(10);
    expect(result.z).toBeLessThanOrEqual(1 - 0.42 + 1e-3);
  });

  it('only climbs when asked to: without the attempt the surface simply blocks', () => {
    const result = resolveCharacterMovement(wallWorld(), 0, 0, 0.8, 0.42, 0.42, MASK, 0.85, false, 'any');
    expect(result.climbTop).toBeNull();
    expect(result.z).toBeLessThanOrEqual(1 - 0.42 + 1e-3);
  });

  it('still mantles a ledge low enough to step onto, with \'any\'', () => {
    const result = resolveCharacterMovement(wallWorld(), 9.5, 0, 0.8, 0.42, 0.42, MASK, 0.85, true, 'any');
    expect(result.climbTop).toBeNull();
    expect(result.mantleTop).toBeCloseTo(10);
  });
});

describe('standing on a collider\'s top', () => {
  it('finds the top under a body at roof level', () => {
    expect(resolveCharacterSupport(wallWorld(), 0, 6, 10, 0.3, MASK)).toBeCloseTo(10);
    // A little sunk into it, as a ground snap leaves the feet.
    expect(resolveCharacterSupport(wallWorld(), 0, 6, 9.8, 0.3, MASK)).toBeCloseTo(10);
    // Falling onto it from above.
    expect(resolveCharacterSupport(wallWorld(), 0, 6, 25, 0.3, MASK)).toBeCloseTo(10);
  });

  it('never hoists a body standing at its foot, or beside it', () => {
    expect(resolveCharacterSupport(wallWorld(), 0, 6, 0, 0.3, MASK)).toBeNull();
    expect(resolveCharacterSupport(wallWorld(), 0, -1, 10, 0.3, MASK)).toBeNull();
    expect(resolveCharacterSupport(wallWorld(), 0, 6, 10, 0.3, CATEGORY_BUILDINGS)).toBeNull();
  });

  it('reads a tilted top where the body is, not at its highest corner', () => {
    const world = createPhysicsWorld();
    // A slab 20 m long, its top at 2 m in the middle, tilted 0.1 rad about x.
    world.addBody(createBody({
      id: 'slab', type: 'static', position: new THREE.Vector3(0, 1.75, 0),
      quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.1),
      colliders: [collider(box(3, 0.25, 10))],
      userData: { category: CATEGORY_BUILDINGS },
    }));
    const lowEnd = resolveCharacterSupport(world, 0, 5, 2, 0.3, MASK)!;
    const surface = 2 - Math.tan(0.1) * 5;
    expect(lowEnd).toBeCloseTo(surface, 1);
    expect(lowEnd).toBeLessThan(2);
  });

  it('follows the footprint of a turned box, not its bounding box', () => {
    const world = wallWorld(Math.PI / 4);
    // Inside the bounding box's corner, outside the box itself.
    expect(resolveCharacterSupport(world, 6.5, 6 + 6.5, 10, 0.3, MASK)).toBeNull();
    expect(resolveCharacterSupport(world, 0, 6, 10, 0.3, MASK)).toBeCloseTo(10);
  });

  it('blocks and supports walkers against dynamic vehicles when CATEGORY_CAR is in movingSolids', () => {
    const world = createPhysicsWorld();
    world.addBody(createBody({
      id: 'car', type: 'dynamic', mass: 1400, position: new THREE.Vector3(0, 0.75, 4),
      colliders: [collider(box(1, 0.75, 2))],
      userData: { category: CATEGORY_CAR },
    }));
    const unblocked = resolveCharacterMovement(world, 0, 0, 1.8, 0.42, 0.85, MASK | CATEGORY_CAR, 0.3, false, 'marked', 0);
    expect(unblocked.z).toBeCloseTo(1.8);
    const blocked = resolveCharacterMovement(world, 0, 0, 1.8, 0.42, 0.85, MASK | CATEGORY_CAR, 0.3, false, 'marked', CATEGORY_CAR);
    expect(blocked.z).toBeLessThanOrEqual(2 - 0.42 + 1e-3);
    expect(resolveCharacterSupport(world, 0, 4, 1.5, 0.3, MASK | CATEGORY_CAR, CATEGORY_CAR)).toBeCloseTo(1.5);
  });
});
