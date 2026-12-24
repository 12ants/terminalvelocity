import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createDrawProbe, drawTimesReport, hideFor } from '@/performance/drawProbe';

function world() {
  const scene = new THREE.Scene();
  const trees = new THREE.Group();
  trees.name = 'world:trees';
  const crown = new THREE.Mesh();
  trees.add(crown);
  const road = new THREE.Mesh();
  road.name = 'world:roads';
  scene.add(trees, road);
  return { scene, crown, road };
}

describe('draw probe', () => {
  it('leaves out what a case names by its nearest world name, and puts it back', () => {
    const { scene, crown, road } = world();
    crown.layers.set(3);
    const mask = crown.layers.mask;
    const putBack = hideFor(scene, (name) => name.startsWith('world:tree'));
    expect([crown.layers.mask, road.layers.mask]).toEqual([0, 1]);
    putBack();
    expect(crown.layers.mask).toBe(mask);
  });

  it('times every case and leaves the scene and the context as they were', () => {
    const { scene, crown, road } = world();
    let time = 0;
    let discard = false;
    const gl = {
      enable: () => { discard = true; }, disable: () => { discard = false; },
      readPixels: () => { time += 1; },
    } as unknown as WebGL2RenderingContext;
    const probe = createDrawProbe(scene, gl, [
      { label: 'everything' },
      { label: 'no trees', hides: (name) => name === 'world:trees' },
      { label: 'corners only', cornersOnly: true },
    ], () => time);
    const draw = () => { time += discard ? 2 : (crown.layers.mask ? 10 : 0) + (road.layers.mask ? 5 : 0); };
    let steps = 1;
    while (!probe.step(draw)) steps += 1;
    expect(steps).toBe(12);
    expect(probe.times()).toEqual([
      { label: 'everything', ms: 16 }, { label: 'no trees', ms: 6 }, { label: 'corners only', ms: 3 },
    ]);
    expect([crown.layers.mask, road.layers.mask, discard]).toEqual([1, 1, false]);
    expect(drawTimesReport(probe.times())[1]).toBe('  everything: 16.0');
  });
});
