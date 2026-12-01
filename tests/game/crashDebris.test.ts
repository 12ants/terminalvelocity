import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createCrashDebris, DEBRIS_COOLDOWN, DEBRIS_POOL, debrisPose, type DebrisBurst } from '@/game/crashDebris';

/** A deterministic stand-in for Math.random. */
function sequence(): () => number {
  let state = 7;
  return () => {
    state = (state * 16807) % 2147483647;
    return state / 2147483647;
  };
}

function burst(overrides: Partial<DebrisBurst> = {}): DebrisBurst {
  return {
    key: 'lamp:a',
    kind: 'street-light',
    point: new THREE.Vector3(0, 0.8, 0),
    normal: new THREE.Vector3(0, 0, -1),
    speed: 15,
    broke: true,
    floorY: 0,
    ...overrides,
  };
}

describe('createCrashDebris', () => {
  it('throws more bits for a hard hit that breaks a prop than for a glancing one', () => {
    const debris = createCrashDebris({ random: sequence() });
    expect(debris.burst(burst(), 1)).toBe(10);
    expect(debris.burst(burst({ key: 'tree:b', kind: 'tree', speed: 4, broke: false }), 1)).toBe(4);
  });

  it('puffs once per prop while it is pressed on', () => {
    const debris = createCrashDebris({ random: sequence() });
    expect(debris.burst(burst(), 1)).toBeGreaterThan(0);
    expect(debris.burst(burst(), 1 + DEBRIS_COOLDOWN / 2)).toBe(0);
    expect(debris.burst(burst(), 1 + DEBRIS_COOLDOWN + 0.01)).toBeGreaterThan(0);
  });

  it('never holds more than its pool', () => {
    const debris = createCrashDebris({ random: sequence() });
    for (let index = 0; index < 40; index += 1) debris.burst(burst({ key: `p${index}` }), 1);
    const mesh = debris.group.children[0] as THREE.InstancedMesh;
    debris.update(1.05);
    expect(mesh.count).toBeLessThanOrEqual(DEBRIS_POOL);
    expect(mesh.count).toBeGreaterThan(0);
  });

  it('draws nothing once every bit has run its life', () => {
    const debris = createCrashDebris({ random: sequence() });
    debris.burst(burst(), 1);
    const mesh = debris.group.children[0] as THREE.InstancedMesh;
    debris.update(1.2);
    expect(mesh.count).toBeGreaterThan(0);
    debris.update(1.95);
    expect(mesh.count).toBe(0);
  });
});

describe('debrisPose', () => {
  const bit = {
    bornAt: 2,
    life: 0.8,
    from: new THREE.Vector3(0, 1, 0),
    velocity: new THREE.Vector3(1, 3, -2),
    spin: new THREE.Vector3(4, 0, 2),
    size: 0.1,
    floorY: 0,
  };

  it('is the same at the same time, however often it is asked', () => {
    const a = debrisPose(bit, 2.3, new THREE.Vector3())!.clone();
    debrisPose(bit, 2.6, new THREE.Vector3());
    expect(debrisPose(bit, 2.3, new THREE.Vector3())!.toArray()).toEqual(a.toArray());
  });

  it('rises, falls, and comes to rest on the floor rather than through it', () => {
    const early = debrisPose(bit, 2.2, new THREE.Vector3())!;
    expect(early.y).toBeGreaterThan(1);
    for (let t = 2; t < 2.8; t += 0.05) expect(debrisPose(bit, t, new THREE.Vector3())!.y).toBeGreaterThanOrEqual(bit.size / 2 - 1e-9);
  });

  it('is gone after its life, and not there before it is born', () => {
    expect(debrisPose(bit, 2.81, new THREE.Vector3())).toBeNull();
    expect(debrisPose(bit, 1.9, new THREE.Vector3())).toBeNull();
  });
});
