import { describe, expect, it } from 'vitest';
import * as THREE from 'three';

import { createLampLightRig, enableLampShadows, LAMP_SHADOW_LAYER, selectLampLights, selectLights } from '@/world/props/lampLightRig';
import type { NoSignPlacement } from '@/world/props/noSigns';
import type { LampPlacement } from '@/world/props/streetLights';

const lamp = (x: number, z: number): LampPlacement => ({ x, z, y: 0, yaw: 0, facing: 0, onDeck: false, style: 'post' });
/** A board facing +z (yaw 0), lit magenta. */
const board = (x: number, z: number): NoSignPlacement => ({ x, z, y: 0, yaw: 0, color: 0xff00aa, poster: 0, seed: 0.5 });

describe('selectLampLights', () => {
  it('picks the nearest lamps, nearest first, and none out of reach', () => {
    const lamps = [lamp(100, 0), lamp(10, 0), lamp(30, 0), lamp(-5, 0), lamp(400, 0)];
    const picks = selectLampLights(lamps, 0, 0, 2);
    expect(picks.map((pick) => pick.index)).toEqual([3, 1]);
    expect(selectLampLights(lamps, 1000, 1000, 2)).toEqual([]);
  });

  it('fades a light out toward the first lamp left without one, so a hand-over is in the dark', () => {
    const lamps = [lamp(2, 0), lamp(20, 0), lamp(24, 0)];
    const [near, far] = selectLampLights(lamps, 0, 0, 2);
    expect(near.weight).toBe(1);
    // The third lamp, at 24m, is where the light runs out; the second is just inside it.
    expect(far.weight).toBeGreaterThan(0);
    expect(far.weight).toBeLessThan(0.5);
    const handedOver = selectLampLights([lamp(2, 0), lamp(24, 0), lamp(24, 0.001)], 0, 0, 2);
    expect(handedOver[1].weight).toBeLessThan(1e-3);
  });
});

describe('selectLights', () => {
  it('ranks lamps and boards together by distance', () => {
    const picks = selectLights([[lamp(20, 0), lamp(5, 0)], [board(2, 0), board(50, 0)]], 0, 0, 3);
    expect(picks.map(({ group, index }) => [group, index])).toEqual([[1, 0], [0, 1], [0, 0]]);
  });
});

describe('createLampLightRig', () => {
  it('moves its lights onto the nearest lamps at night, and turns them off by day without removing any', () => {
    const rig = createLampLightRig(2);
    const scene = new THREE.Scene();
    rig.attach(scene);
    const lamps = [lamp(0, 0), lamp(30, 0)];
    expect(rig.update(lamps, 1, 0, 1)).toBe(true);
    expect(rig.lights[0].intensity).toBeGreaterThan(0);
    expect(rig.lights[0].position.x).toBeCloseTo(0, 6);
    // Nothing moved: no shadow redraw asked for.
    expect(rig.update(lamps, 1, 0, 1)).toBe(false);
    rig.update(lamps, 1, 0, 0);
    expect(rig.lights.every((light) => light.intensity === 0)).toBe(true);
    expect(scene.children.filter((child) => child instanceof THREE.SpotLight)).toHaveLength(2);
    // Their shadow cameras see the moving bodies only.
    expect(rig.lights[0].shadow.camera.layers.mask).toBe(1 << LAMP_SHADOW_LAYER);
    rig.dispose();
    expect(scene.children.filter((child) => child instanceof THREE.SpotLight)).toHaveLength(0);
  });

  it('gives a body the lamp-shadow layer beside the one it is drawn on', () => {
    const body = new THREE.Group();
    const mesh = new THREE.Mesh();
    body.add(mesh);
    enableLampShadows(body);
    expect(mesh.layers.isEnabled(0)).toBe(true);
    expect(mesh.layers.isEnabled(LAMP_SHADOW_LAYER)).toBe(true);
  });
});

describe('lit boards on the lamp lights', () => {
  it('gives the nearest board a light in its own colour, stronger than a lamp, out from the face the player is in front of', () => {
    const rig = createLampLightRig(1);
    rig.attach(new THREE.Scene());
    const lamps = [lamp(30, 0)];
    const boards = [board(0, 0)];
    expect(rig.update(lamps, 0, 4, 1, boards)).toBe(true);
    const [light] = rig.lights;
    expect(light.color.getHex()).toBe(0xff00aa);
    expect(light.position.z).toBeGreaterThan(0);
    expect(light.target.position.z).toBeGreaterThan(light.position.z);
    const boardIntensity = light.intensity;

    // Round the back of it: the light turns round with the player, which the shadow map
    // has to be redrawn for.
    expect(rig.update(lamps, 0, -4, 1, boards)).toBe(true);
    expect(light.position.z).toBeLessThan(0);
    expect(light.target.position.z).toBeLessThan(light.position.z);
    expect(rig.update(lamps, 0, -4, 1, boards)).toBe(false);

    // Walked off to the lamp: the light is a lamp's again, warm and gentler.
    expect(rig.update(lamps, 30, 1, 1, boards)).toBe(true);
    expect(light.color.getHex()).not.toBe(0xff00aa);
    expect(light.intensity).toBeLessThan(boardIntensity);
    rig.dispose();
  });

  it('modulates SpotLight intensity with the fixture flicker curve when timeSeconds is provided', () => {
    const rig = createLampLightRig(1);
    rig.attach(new THREE.Scene());
    // Pick a board seed whose tier is faulty (> 0) so its intensity varies over time.
    let faultySeed = 0;
    for (let i = 0; i < 100; i += 1) {
      const candidate = (i + 0.5) / 100;
      const boards = [{ ...board(0, 0), seed: candidate }];
      const samples = new Set<number>();
      for (let t = 0; t < 6; t += 0.1) {
        rig.update([], 0, 4, 1, boards, t);
        samples.add(Math.round(rig.lights[0].intensity * 100));
      }
      if (samples.size > 2) {
        faultySeed = candidate;
        break;
      }
    }
    expect(faultySeed).toBeGreaterThan(0);
    rig.dispose();
  });
});
