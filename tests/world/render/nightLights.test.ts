import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createNightLights } from '@/world/render/nightLights';

function setup(lit = false) {
  const scene = new THREE.Scene();
  const sun = new THREE.DirectionalLight();
  const lamp = new THREE.SpotLight();
  scene.add(sun, lamp);
  const add = () => {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
    scene.add(mesh);
    return mesh;
  };
  const programs: Array<{ ready: boolean; isReady(): boolean }> = [];
  const compiled: Array<{ object: THREE.Object3D; lights: THREE.Object3D[] }> = [];
  let time = 0;
  const lights = createNightLights({
    scene,
    spotlights: [lamp],
    renderer: { info: { programs } },
    compile(object, standIn) {
      const seen: THREE.Object3D[] = [];
      standIn.traverseVisible((light) => seen.push(light));
      compiled.push({ object, lights: seen });
      const program = { ready: false, isReady: () => program.ready };
      programs.push(program);
    },
    lit,
    now: () => time,
  });
  return {
    scene, sun, lamp, add, programs, compiled, lights,
    link: () => { for (const program of programs) program.ready = true; },
    wait: (ms: number) => { time += ms; },
  };
}

describe('createNightLights', () => {
  it('opens with the spotlights in the scene only at night', () => {
    expect(setup(false).lamp.visible).toBe(false);
    expect(setup(true).lamp.visible).toBe(true);
  });

  it('prepares the other set a program at a time, without touching the live scene', () => {
    const { sun, lamp, add, compiled, lights, link, wait } = setup();
    add();
    add();
    expect(lights.update(false, true)).toBe(false);
    expect(compiled).toHaveLength(1);
    expect(compiled[0].lights).toEqual([sun, lamp]);
    expect(lamp.visible).toBe(false);
    wait(1_000);
    lights.update(false, true);
    expect(compiled).toHaveLength(1); // The first is still linking.
    link();
    lights.update(false, true);
    expect(compiled).toHaveLength(2);
    link();
    wait(1_000);
    lights.update(false, true);
    expect(compiled).toHaveLength(2);
  });

  it('switches only once every program is linked, and prepares at full pace meanwhile', () => {
    const { lamp, add, compiled, lights, link } = setup();
    add();
    add();
    expect(lights.update(true, false)).toBe(false);
    expect(compiled).toHaveLength(2);
    expect(lamp.visible).toBe(false);
    link();
    expect(lights.update(true, false)).toBe(true);
    expect(lamp.visible).toBe(true);
    expect(lights.lit()).toBe(true);
    // And back at once: three keeps both programs with each material.
    expect(lights.update(false, false)).toBe(true);
    expect(compiled).toHaveLength(2);
  });

  it('prepares what the world gains later, and all of it again after a reset', () => {
    const { add, compiled, lights, link } = setup();
    lights.hold(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial()));
    lights.update(true, false);
    link();
    expect(lights.update(true, false)).toBe(true);
    expect(compiled).toHaveLength(1);
    const added = add();
    lights.refresh();
    lights.update(false, false);
    expect(compiled).toHaveLength(2);
    expect(compiled[1].object).toBe(added);
    link();
    lights.update(false, false);
    lights.reset();
    lights.update(true, false);
    expect(compiled).toHaveLength(4);
  });
});
