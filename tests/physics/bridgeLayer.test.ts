import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { BRIDGE_ADD_RANGE, BRIDGE_DROP_RANGE, createBridgeLayer } from '@/physics/bridgeLayer';
import { createPhysicsWorld } from '@/physics/world';
import type { BridgeCollider } from '@/world/roads/bridgeColliders';

const frame = (id: string, x: number, z: number, half = new THREE.Vector3(2, 0.3, 4)): BridgeCollider => ({
  id,
  position: new THREE.Vector3(x, 6, z),
  quaternion: new THREE.Quaternion(),
  halfExtents: half,
});

const bridgeIds = (world: ReturnType<typeof createPhysicsWorld>) =>
  world.bodies().filter((body) => body.userData.layer === 'bridges').map((body) => body.id).sort();

describe('bridge layer', () => {
  it('gives a body to each frame in range, and none beyond it', () => {
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    const reach = new THREE.Vector3(2, 0.3, 4).length();
    layer.setColliders([
      frame('near', 20, 0),
      frame('edge', BRIDGE_ADD_RANGE + reach - 1, 0),
      frame('far', BRIDGE_ADD_RANGE + reach + 1, 0),
    ]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(bridgeIds(world)).toEqual(['edge', 'near']);
  });

  it('keeps a body between the add and drop ranges, and drops it past the drop range', () => {
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    layer.setColliders([frame('deck', 0, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(bridgeIds(world)).toEqual(['deck']);
    // Out past where it would be added, but not past where it is dropped.
    layer.update(new THREE.Vector3((BRIDGE_ADD_RANGE + BRIDGE_DROP_RANGE) / 2 + 4, 0, 0));
    expect(bridgeIds(world)).toEqual(['deck']);
    layer.update(new THREE.Vector3(BRIDGE_DROP_RANGE + 20, 0, 0));
    expect(bridgeIds(world)).toEqual([]);
  });

  it('looks again only once the focus has moved 15m', () => {
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    layer.setColliders([frame('ahead', BRIDGE_ADD_RANGE + 10, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(bridgeIds(world)).toEqual([]);
    layer.update(new THREE.Vector3(10, 0, 0));
    expect(bridgeIds(world)).toEqual([]);
    layer.update(new THREE.Vector3(16, 0, 0));
    expect(bridgeIds(world)).toEqual(['ahead']);
  });

  it('starts over for a new set of colliders, and ignores the same set handed back', () => {
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    const first = [frame('a', 0, 0)];
    layer.setColliders(first);
    layer.update(new THREE.Vector3(0, 0, 0));
    layer.setColliders(first);
    expect(bridgeIds(world)).toEqual(['a']);
    layer.setColliders([frame('b', 5, 0)]);
    expect(bridgeIds(world)).toEqual([]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(bridgeIds(world)).toEqual(['b']);
    layer.dispose();
    expect(bridgeIds(world)).toEqual([]);
  });

  it('keeps the same bodies a plain distance test would, along a long drive', () => {
    // A scatter of frames of every size, and a focus driving through them.
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const frames = Array.from({ length: 3_000 }, (_, index) => frame(
      `f${index}`,
      random() * 2_000 - 1_000,
      random() * 2_000 - 1_000,
      new THREE.Vector3(1 + random() * 30, 0.3, 1 + random() * 6),
    ));
    const world = createPhysicsWorld();
    const layer = createBridgeLayer(world);
    layer.setColliders(frames);
    const expected = new Set<string>();
    const focus = new THREE.Vector3(-900, 0, -700);
    for (let step = 0; step < 120; step += 1) {
      focus.x += 16;
      focus.z += 12 * Math.sin(step / 9);
      layer.update(focus);
      for (const candidate of frames) {
        const distance = Math.hypot(candidate.position.x - focus.x, candidate.position.z - focus.z);
        const reach = candidate.halfExtents.length();
        if (expected.has(candidate.id)) {
          if (distance > BRIDGE_DROP_RANGE + reach) expected.delete(candidate.id);
        } else if (distance < BRIDGE_ADD_RANGE + reach) {
          expected.add(candidate.id);
        }
      }
      expect(bridgeIds(world)).toEqual([...expected].sort());
    }
  });
});
