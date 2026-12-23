import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { sendLightsOnceARender } from '@/world/render/lightUniforms';

describe('sendLightsOnceARender', () => {
  it('sends the lights once a render and whenever they are another scene\'s, and the rest always', () => {
    const spot = vi.fn();
    const colour = vi.fn();
    const map = { spotLights: { setValue: spot }, diffuse: { setValue: colour } };
    const info = { render: { frame: 1 } } as unknown as Pick<THREE.WebGLInfo, 'render'>;
    sendLightsOnceARender({ map }, info);
    const [city, other] = [[1], [1]];
    map.spotLights.setValue('gl', city);
    map.spotLights.setValue('gl', city);
    expect(spot).toHaveBeenCalledTimes(1);
    map.spotLights.setValue('gl', other);
    map.spotLights.setValue('gl', city);
    expect(spot).toHaveBeenCalledTimes(3);
    info.render.frame = 2;
    map.spotLights.setValue('gl', city);
    expect(spot).toHaveBeenCalledTimes(4);
    map.diffuse.setValue('gl', 1);
    map.diffuse.setValue('gl', 1);
    expect(colour).toHaveBeenCalledTimes(2);
  });

  it('leaves a light that is out alone until it is lit, and tells the program once that it went out', () => {
    const lamp = vi.fn();
    const element = { setValue: lamp };
    const spotLights = {
      seq: [element],
      setValue(gl: unknown, value: unknown) { element.setValue(gl, (value as unknown[])[0]); },
    };
    const info = { render: { frame: 0 } } as unknown as Pick<THREE.WebGLInfo, 'render'>;
    sendLightsOnceARender({ map: { spotLights } }, info);
    const light = { color: new THREE.Color(0, 0, 0) };
    const sentAfter = (lit: number) => {
      light.color.setScalar(lit);
      info.render.frame += 1;
      spotLights.setValue('gl', [light]);
      return lamp.mock.calls.length;
    };
    expect([0, 0, 1, 1, 0, 0, 0.5].map(sentAfter)).toEqual([1, 1, 2, 3, 4, 4, 5]);
  });

  it('takes a program with no lights', () => {
    expect(() => sendLightsOnceARender(undefined, { render: { frame: 0 } } as never)).not.toThrow();
  });
});
