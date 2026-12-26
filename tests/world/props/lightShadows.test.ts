import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import {
  createContactShadow, createLightShadows, lampShadowSources, lightShadow, MAX_LIGHT_SHADOWS, shadowShares, signShadowSources,
  trafficSignalShadowSources, type LightShadowSource,
} from '@/world/props/lightShadows';
import { createBodySilhouettes, type BodySilhouettes } from '@/world/props/bodySilhouettes';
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

  it('has none outside the pool, and next to no length right under the light', () => {
    expect(lightShadow(lamp, { ...body, z: 40 })).toBeNull();
    const under = lightShadow({ ...lamp, poolZ: 0 }, { ...body, z: 0 })!;
    expect(under.length).toBe(0);
    expect(Math.hypot(under.dirX, under.dirZ)).toBe(1);
  });

  it('is marked as cut short only where it is longer than it may be', () => {
    expect(lightShadow(lamp, body)!.clipped).toBe(0);
    expect(lightShadow({ ...lamp, lightY: 1 }, body)!.clipped).toBe(1);
  });
});

describe('shadowShares', () => {
  it('takes out no more than each light gives', () => {
    expect(shadowShares([0.5], 3)).toEqual([0.5]);
    const shares = shadowShares([1, 0.6, 0.4], 3);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 5);
  });

  it('fades the last shadow out as the light left out comes level with it', () => {
    expect(shadowShares([1, 0.5, 0.5], 2)[1]).toBe(0);
    expect(shadowShares([1, 0.5, 0.1], 2)[1]).toBeGreaterThan(0.3);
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
    lights.setCaster({ ...body, x: 1 });
    lights.group.updateMatrixWorld();
    expect(at.setFromMatrixPosition(first.matrixWorld).x).toBe(1);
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

  it('draws fewer when asked to, and only the lamps where the rest have real lights', () => {
    const lights = createLightShadows([{ ...lamp, poolOnly: true }, { ...lamp, x: 4 }, { ...lamp, x: -4 }]);
    lights.setNight(1);
    lights.setCaster({ ...body, z: 4, limit: 1 });
    expect(visible(lights)).toBeLessThanOrEqual(1);
    lights.setCaster({ ...body, poolOnly: true });
    expect(visible(lights)).toBe(1);
  });

  it('lies on the ground from behind the body to past the end, but climbs no wall', () => {
    const lights = createLightShadows([lamp]);
    const heights = () => {
      const mesh = lights.group.children[0] as THREE.Mesh;
      const { array } = mesh.geometry.getAttribute('position');
      const along: Array<[number, number]> = [];
      for (let at = 0; at < array.length; at += 6) along.push([array[at + 2], array[at + 1]]);
      return along;
    };
    lights.setNight(1);
    lights.setCaster({ ...body, groundAt: (_x, z) => (z - body.z) * 0.2 });
    const sloped = heights();
    expect(sloped[0][0]).toBeLessThan(0);
    expect(sloped.at(-1)![0]).toBeGreaterThan(lightShadow(lamp, body)!.length);
    for (const [z, y] of sloped) expect(y - z * 0.2).toBeCloseTo(0.015, 4);

    lights.setCaster({ ...body, x: 0.5, groundAt: (_x, z) => (z > body.z + 1 ? 9 : 0) });
    for (const [, y] of heights()) expect(y).toBeLessThan(0.1);
  });

  it('is empty and harmless with no lights', () => {
    const lights = createLightShadows([]);
    lights.setCaster(body);
    lights.setNight(1);
    expect(lights.group).toBeInstanceOf(THREE.Group);
  });
});

describe('body outlines', () => {
  const visibleUniforms = (group: THREE.Group) => group.children
    .filter((child) => child.visible)
    .map((child) => ((child as THREE.Mesh).material as THREE.ShaderMaterial).uniforms);

  it('reads a point of the body back where the line from the light through it meets the ground', () => {
    const silhouettes = createBodySilhouettes(2);
    const light = new THREE.Vector3(100, 8, -40);
    const head = new THREE.Vector3(103, 1.7, -36);
    expect(silhouettes.aim(1, light, new THREE.Vector3(103, 0.9, -36), 1.1)).toBe(true);
    const toTexture = silhouettes.toTexture(1, new THREE.Matrix4());
    const ground = light.clone().lerp(head, light.y / (light.y - head.y));
    const a = head.clone().applyMatrix4(toTexture);
    const b = ground.clone().applyMatrix4(toTexture);
    expect(ground.y).toBeCloseTo(0, 5);
    expect(b.x).toBeCloseTo(a.x, 5);
    expect(b.y).toBeCloseTo(a.y, 5);
    // Inside its own tile.
    const range = silhouettes.tileRange(1, new THREE.Vector2());
    expect(a.x).toBeGreaterThan(range.x);
    expect(a.x).toBeLessThan(range.y);
  });

  it('sees straight down, and gives up on a light inside the body', () => {
    const silhouettes = createBodySilhouettes(1);
    const centre = new THREE.Vector3(0, 1, 0);
    expect(silhouettes.aim(0, new THREE.Vector3(0, 8, 0), centre, 1)).toBe(true);
    expect(silhouettes.toTexture(0, new THREE.Matrix4()).elements.every(Number.isFinite)).toBe(true);
    expect(silhouettes.aim(0, new THREE.Vector3(0, 1.5, 0), centre, 1)).toBe(false);
  });

  it('is asked for only for a body, and only for the shadows on show', () => {
    const real = createBodySilhouettes(MAX_LIGHT_SHADOWS);
    const drawn: number[] = [];
    const silhouettes: BodySilhouettes = { ...real, draw: (_renderer, _body, count) => drawn.push(count) };
    const lights = createLightShadows([lamp], silhouettes);
    const renderer = {} as Parameters<typeof lights.drawOutlines>[0];
    lights.setNight(1);
    lights.setCaster(body);
    lights.drawOutlines(renderer);
    expect(drawn).toEqual([]);
    expect(visibleUniforms(lights.group)[0].uHasOutline.value).toBe(false);
    lights.setCaster({ ...body, body: new THREE.Group() });
    lights.drawOutlines(renderer);
    expect(drawn).toEqual([1]);
    expect(visibleUniforms(lights.group)[0].uHasOutline.value).toBe(true);
    lights.setNight(0);
    lights.drawOutlines(renderer);
    expect(drawn).toEqual([1, 0]);
  });

  it('leaves the renderer as it was and the body in its own scene', () => {
    const silhouettes = createBodySilhouettes(2);
    const world = new THREE.Scene();
    const figure = new THREE.Group();
    world.add(figure);
    const state = { target: null as unknown, color: new THREE.Color(0x123456), alpha: 0.5, renders: 0, dueInside: [] as boolean[] };
    const renderer = {
      autoClear: true,
      shadowMap: { needsUpdate: true },
      getRenderTarget: () => state.target,
      setRenderTarget: (target: unknown) => { state.target = target; },
      getClearColor: (out: THREE.Color) => out.copy(state.color),
      getClearAlpha: () => state.alpha,
      setClearColor: (color: THREE.ColorRepresentation, alpha: number) => { state.color.set(color); state.alpha = alpha; },
      clear: () => {},
      render: (scene: THREE.Scene) => {
        expect(scene.children).toEqual([figure]);
        state.renders += 1;
        state.dueInside.push(renderer.shadowMap.needsUpdate);
      },
    };
    silhouettes.draw(renderer as unknown as Parameters<BodySilhouettes['draw']>[0], figure, 2);
    expect(state.renders).toBe(2);
    expect(state.dueInside).toEqual([false, false]);
    expect(renderer.shadowMap.needsUpdate).toBe(true);
    expect(renderer.autoClear).toBe(true);
    expect(state.target).toBeNull();
    expect(state.color.getHex()).toBe(0x123456);
    expect(state.alpha).toBe(0.5);
    expect(figure.parent).toBe(world);
  });
});

describe('createContactShadow', () => {
  const shadow = () => {
    const contact = createContactShadow();
    const mesh = contact.group.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    return { contact, mesh, strength: () => mesh.material.uniforms.uStrength.value as number };
  };

  it('lies round the body with no light near, and goes with it', () => {
    const { contact, mesh, strength } = shadow();
    expect(mesh.visible).toBe(false);
    contact.setCaster(body);
    expect(mesh.visible).toBe(true);
    expect(strength()).toBeGreaterThan(0);
    const { array } = mesh.geometry.getAttribute('position');
    const xs = Array.from(array).filter((_, at) => at % 3 === 0);
    expect(Math.min(...xs)).toBeCloseTo(-Math.max(...xs), 5);
    expect(Math.max(...xs)).toBeLessThan(1);
    contact.setCaster(null);
    expect(mesh.visible).toBe(false);
  });

  it('stays on the ground under a jump, fainter, and is gone from up high', () => {
    const { contact, mesh, strength } = shadow();
    contact.setCaster({ ...body, groundAt: () => 0 });
    const standing = strength();
    contact.setCaster({ ...body, y: 1, groundAt: () => 0 });
    expect(strength()).toBeLessThan(standing);
    expect(mesh.geometry.getAttribute('position').getY(0) + mesh.position.y).toBeCloseTo(0.015, 4);
    contact.setCaster({ ...body, y: 20, groundAt: () => 0 });
    expect(mesh.visible).toBe(false);
  });
});
