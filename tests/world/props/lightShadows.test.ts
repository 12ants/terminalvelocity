import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createLightShadows, lampShadowSources, lightShadow, MAX_LIGHT_SHADOWS, signShadowSources,
  trafficSignalShadowSources, type LightShadowSource,
} from '@/world/props/lightShadows';
import { fixTransforms } from '@/world/render/stillTransforms';

const lamp: LightShadowSource = { x: 0, z: 0, lightY: 8, poolX: 0, poolZ: 2.5, radius: 15 };
const body = { x: 0, z: 6, y: 0, radius: 0.3, height: 1.75 };

describe('lightShadow', () => {
  it('throws straight away from the light, longer the farther he stands', () => {
    const near = lightShadow(lamp, body)!;
    const far = lightShadow(lamp, { ...body, z: 10 })!;
    expect(near.dirZ).toBeCloseTo(1, 5);
    expect(near.length).toBeCloseTo((6 * 1.75) / (8 - 1.75), 5);
    expect(far.length).toBeGreaterThan(near.length);
    expect(far.strength).toBeLessThan(near.strength);
  });

  it('is longer from a lower light, and clamped rather than infinite', () => {
    const low = lightShadow({ ...lamp, lightY: 3 }, body)!;
    expect(low.length).toBeGreaterThan(lightShadow(lamp, body)!.length);
    expect(lightShadow({ ...lamp, lightY: 1 }, body)!.length).toBeLessThanOrEqual(7);
  });

  it('has none outside the pool or right under the light', () => {
    expect(lightShadow(lamp, { ...body, z: 40 })).toBeNull();
    expect(lightShadow({ ...lamp, poolZ: 0 }, { ...body, z: 0.2 })).toBeNull();
  });
});

describe('shadow sources', () => {
  it('lights a lamp from its lens and a board from its face', () => {
    const [source] = lampShadowSources([{ x: 0, z: 0, y: 0, yaw: 0, facing: 0, onDeck: false, style: 'post' }]);
    expect(source.lightY).toBeGreaterThan(4.5);
    const [board] = signShadowSources([{ x: 3, z: 4, yaw: 0, color: 0xff2d95, poster: 0, seed: 0 }]);
    expect(board.lightY).toBeGreaterThan(2.3);
    expect([board.x, board.z]).toEqual([3, 4]);
  });
});

describe('traffic signal shadows', () => {
  it('lights from the head, both ways along the street, as strong as a lamp', () => {
    const [source] = trafficSignalShadowSources([{ id: 'sig', x: 0, z: 0, y: 0.1, yaw: 0, group: 0, offsetSeconds: 0, stops: [] }]);
    expect(source.id).toBe('sig');
    expect(source.lightY).toBeGreaterThan(3);
    for (const z of [4, -4]) {
      const shadow = lightShadow(source, { x: 0.5, z, y: 0.1, radius: 0.3, height: 1.75 });
      expect(shadow!.strength).toBeGreaterThan(0.5);
      // Away from the head.
      expect(Math.sign(shadow!.dirZ)).toBe(Math.sign(z));
    }
  });
});

describe('createLightShadows', () => {
  const batch = () => createLightShadows([lamp, { ...lamp, x: 4, poolX: 4 }, { ...lamp, x: -4, poolX: -4 }, { ...lamp, x: 8, poolX: 8 }]);
  const visible = (b: ReturnType<typeof batch>) => b.group.children.filter((child) => child.visible).length;

  it('moves with what throws them in a world whose transforms are fixed', () => {
    const lights = batch();
    fixTransforms(lights.group);
    lights.setNight(1);
    lights.setCaster(body);
    lights.group.updateMatrixWorld();
    const [first] = lights.group.children;
    const at = new THREE.Vector3().setFromMatrixPosition(first.matrixWorld);
    expect([at.x, at.z]).toEqual([body.x, body.z]);
    expect(first.matrixWorld.determinant()).not.toBeCloseTo(1, 1);
  });

  it('draws the strongest few, only at night and only near a light', () => {
    const lights = batch();
    lights.setCaster(body);
    lights.setNight(0);
    expect(visible(lights)).toBe(0);
    lights.setNight(1);
    expect(visible(lights)).toBe(MAX_LIGHT_SHADOWS);
    lights.setCaster({ ...body, z: 200 });
    expect(visible(lights)).toBe(0);
    lights.setCaster(null);
    expect(visible(lights)).toBe(0);
  });

  it('hides decals from a disabled source immediately', () => {
    const lights = createLightShadows([{ ...lamp, id: 'street-light:0.00:0.00' }]);
    lights.setCaster(body);
    lights.setNight(1);
    expect(visible(lights)).toBe(1);
    lights.setDisabled('street-light:0.00:0.00');
    expect(visible(lights)).toBe(0);
  });

  it('is empty and harmless with no lights', () => {
    const lights = createLightShadows([]);
    lights.setCaster(body);
    lights.setNight(1);
    expect(lights.group).toBeInstanceOf(THREE.Group);
  });
});
