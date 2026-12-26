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

  it('lights a low-quality night by the few, without hurrying', () => {
    const scene = new THREE.Scene();
    const [lamp, stand] = [new THREE.SpotLight(), new THREE.SpotLight()];
    const meshes = [0, 1].map(() => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial()));
    scene.add(lamp, stand, ...meshes);
    const programs: object[] = [];
    const compiledFor: THREE.Object3D[][] = [];
    let time = 0;
    const lights = createNightLights({
      scene, spotlights: [lamp], fewLights: [stand], lit: true, now: () => time,
      renderer: { info: { programs } },
      compile(_object, standIn) {
        const seen: THREE.Object3D[] = [];
        standIn.traverseVisible((light) => seen.push(light));
        compiledFor.push(seen);
        programs.push({});
      },
    });
    // One program at a time, though the set is wanted now, and none without time for it.
    expect(lights.update(true, false, true)).toBe(false);
    expect(compiledFor).toHaveLength(0);
    expect(lights.update(true, true, true)).toBe(false);
    expect(compiledFor).toEqual([[stand]]);
    time += 1_000;
    let switched = false;
    for (let frame = 0; frame < 3 && !switched; frame += 1) switched = lights.update(true, true, true);
    expect(switched).toBe(true);
    expect([lamp.visible, stand.visible, lights.lit()]).toEqual([false, true, true]);
    // Back at full quality without a new program for what had one.
    time += 1_000;
    expect(lights.update(true, false, false)).toBe(false);
    lights.update(true, true, false);
    expect([lamp.visible, stand.visible]).toEqual([true, false]);
    expect(compiledFor).toHaveLength(2);
  });

  it('opens on the few, day and night, with nothing to prepare or change at dusk', () => {
    const scene = new THREE.Scene();
    const [lamp, stand] = [new THREE.SpotLight(), new THREE.SpotLight()];
    scene.add(lamp, stand, new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial()));
    const compiled: THREE.Object3D[] = [];
    let time = 0;
    const lights = createNightLights({
      scene, spotlights: [lamp], fewLights: [stand], lit: false, few: true, now: () => time,
      renderer: { info: { programs: [] } },
      compile: (object) => { compiled.push(object); },
    });
    expect([lamp.visible, stand.visible]).toEqual([false, true]);
    for (; time < 10_000; time += 1_000) expect(lights.update(time > 5_000, true, true)).toBe(false);
    expect(compiled).toEqual([]);
    // Without them it is day again, once what is lit has the programs for one.
    expect(lights.update(false, true, false)).toBe(true);
    expect(compiled).toHaveLength(1);
    expect([lamp.visible, stand.visible, lights.lit()]).toEqual([false, false, false]);
  });

  it('leaves unlit materials as they are', () => {
    const { scene, add, compiled, lights } = setup();
    scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()),
      new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial()));
    const lit = add();
    lights.update(true, false);
    expect(compiled.map(({ object }) => object)).toEqual([lit]);
  });
});
