import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { createHorseHerd, HERD_MOST, type HerdGround, type HerdTick } from '@/game/vehicles/horseHerd';
import type { FieldData } from '@/game/vehicles/horseField';
import type { HorseModel } from '@/game/vehicles/horseModel';

const square = (half: number) => [{ x: -half, z: -half }, { x: half, z: -half }, { x: half, z: half }, { x: -half, z: half }];
const meadow: FieldData = {
  roads: [], buildings: [], water: [], parks: [{ id: 'm', kind: 'grass', cover: 'meadow', rings: [square(3000)] }],
};
const ground: HerdGround = { groundAt: () => 0, canStandAt: () => true, slide: ({ x, z }) => ({ x, z }) };
const tick: HerdTick = { ...ground, x: 0, z: 0, person: null, other: null, threatTo: () => null };

function herd() {
  const scene = new THREE.Scene();
  const made: number[] = [];
  const load = vi.fn((seed: number) => {
    made.push(seed);
    const group = new THREE.Group();
    return Promise.resolve({ group, update: vi.fn(), setCoat: vi.fn(), dispose: vi.fn() } as unknown as HorseModel);
  });
  return { scene, made, load, herd: createHorseHerd(scene, load) };
}
const fill = async (loose: ReturnType<typeof herd>['herd'], x = 0) => {
  for (let k = 0; k < 40; k += 1) {
    loose.populate(meadow, x, 0, ground);
    await new Promise((done) => { setTimeout(done, 0); });
  }
};

describe('the herd', () => {
  it('fills the fields round the player, a few and no more, on models it uses again', async () => {
    const { herd: loose, scene, load } = herd();
    await fill(loose);
    expect(loose.states()).toHaveLength(HERD_MOST);
    expect(scene.children).toHaveLength(HERD_MOST);
    await fill(loose, 2000);
    expect(loose.states()).toHaveLength(HERD_MOST);
    for (const { x } of loose.states()) expect(x).toBeGreaterThan(1500);
    expect(load).toHaveBeenCalledTimes(HERD_MOST);
    loose.dispose();
    expect(scene.children).toHaveLength(0);
  });

  it('hands one over to be ridden, and does not grow another in its place', async () => {
    const { herd: loose } = herd();
    await fill(loose);
    const [first] = loose.states();
    const found = loose.inReach(first)!;
    expect(found.distance).toBe(0);
    loose.take(found.horse);
    expect(loose.states()).toHaveLength(HERD_MOST - 1);
    await fill(loose);
    expect(loose.states().some(({ x, z }) => x === first.x && z === first.z)).toBe(false);
    loose.give(found.horse);
    expect(loose.inReach(first)?.horse.key).toBe(found.horse.key);
  });

  it('keeps them off each other as they wander', async () => {
    const { herd: loose } = herd();
    await fill(loose);
    const start = loose.states().map(({ x, z }) => ({ x, z }));
    let nearest = Infinity;
    for (let k = 0; k < 60 * 90; k += 1) {
      loose.tick(1 / 60, tick);
      const states = loose.states();
      states.forEach((a, i) => states.slice(i + 1).forEach((b) => { nearest = Math.min(nearest, Math.hypot(a.x - b.x, a.z - b.z)); }));
    }
    expect(nearest).toBeGreaterThan(0.8);
    const wandered = loose.states().filter(({ x, z }, i) => Math.hypot(x - start[i].x, z - start[i].z) > 3);
    expect(wandered.length).toBeGreaterThan(4);
  });
});
