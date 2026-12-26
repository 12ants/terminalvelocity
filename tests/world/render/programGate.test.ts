import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { installProgramGate, type ProgramGateRenderer } from '@/world/render/programGate';

function setup() {
  let time = 0;
  const store = new Map<THREE.Material, { programs?: Map<string, { ready: boolean; isReady(): boolean }> }>();
  const properties = {
    get(material: THREE.Material) {
      if (!store.has(material)) store.set(material, {});
      return store.get(material)!;
    },
  };
  const drawn: THREE.Object3D[] = [];
  const renderer: ProgramGateRenderer = {
    properties,
    renderBufferDirect: (_camera, _scene, _geometry, _material, object) => { drawn.push(object); },
  };
  const program = () => {
    const made = { ready: false, isReady: () => made.ready };
    return made;
  };
  const compile = vi.fn((object: THREE.Object3D) => {
    properties.get((object as THREE.Mesh).material as THREE.Material).programs = new Map([['a', program()]]);
  });
  const gate = installProgramGate(renderer, compile, () => time);
  const mesh = () => new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial());
  const world = new THREE.Scene();
  const send = (object: THREE.Mesh, material = object.material as THREE.Material, scene = world) => renderer.renderBufferDirect(
    new THREE.Camera(), scene, object.geometry, material, object, null as unknown as THREE.GeometryGroup,
  );
  /** One frame drawing these; what of them reached the screen. */
  const frame = (...objects: THREE.Mesh[]) => {
    drawn.length = 0;
    gate.draw(world, () => { for (const object of objects) send(object); });
    return [...drawn];
  };
  const link = (object: THREE.Mesh) => {
    for (const made of store.get(object.material as THREE.Material)!.programs!.values()) made.ready = true;
  };
  return { gate, world, mesh, send, frame, link, compile, drawn, wait: (ms: number) => { time += ms; } };
}

describe('installProgramGate', () => {
  it('leaves a new surface out until its program is linked, and compiles it once', () => {
    const { mesh, frame, link, compile } = setup();
    const car = mesh();
    expect(frame(car)).toEqual([]);
    expect(frame(car)).toEqual([]);
    expect(compile).toHaveBeenCalledExactlyOnceWith(car);
    link(car);
    expect(frame(car)).toEqual([car]);
  });

  it('compiles one object a frame, and draws the rest of the scene meanwhile', () => {
    const { mesh, frame, link, compile } = setup();
    const [road, first, second] = [mesh(), mesh(), mesh()];
    frame(road);
    link(road);
    compile.mockClear();
    expect(frame(road, first, second)).toEqual([road]);
    expect(compile).toHaveBeenCalledTimes(1);
    expect(frame(road, first, second)).toEqual([road]);
    expect(compile.mock.calls.map(([object]) => object)).toEqual([first, second]);
  });

  it('never holds back an override, another scene, or anything drawn outside a gated frame', () => {
    const { gate, world, mesh, send, drawn } = setup();
    const car = mesh();
    gate.draw(world, () => send(car, new THREE.MeshDepthMaterial()));
    expect(drawn).toEqual([car]);
    send(car);
    expect(drawn).toEqual([car, car]);
    // The post pass draws the frame itself from a scene of its own.
    gate.draw(world, () => send(car, undefined, new THREE.Scene()));
    expect(drawn).toEqual([car, car, car]);
  });

  it('draws a surface whose link never reports back after a while', () => {
    const { gate, mesh, frame, wait } = setup();
    const car = mesh();
    frame(car);
    wait(14_900);
    expect(frame(car)).toEqual([]);
    expect(gate.holding()).toBe(true);
    wait(200);
    expect(frame(car)).toEqual([car]);
    expect(gate.holding()).toBe(false);
  });
});
