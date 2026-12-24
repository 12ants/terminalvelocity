import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTrafficLights, walkFigures } from '@/world/roads/trafficLightMeshes';
import {
  SIGNAL_AMBER_SECONDS,
  SIGNAL_CYCLE_SECONDS,
  SIGNAL_GREEN_SECONDS,
  SIGNAL_LIGHT_FADE_SECONDS,
  SIGNAL_TOP,
  type TrafficSignal,
} from '@/world/roads/trafficLights';

const signal = (overrides: Partial<TrafficSignal> = {}): TrafficSignal => ({
  x: 0, z: 0, yaw: 0, group: 0, offsetSeconds: 0, stops: [], ...overrides,
});
/** A junction's two streets: one mast in each, the second crossing the first. */
const junction = (): TrafficSignal[] => [signal({ x: -12 }), signal({ z: 12, yaw: Math.PI / 2, group: 1 })];
const RED = 0;
const GREEN = 2;

const build = (signals: TrafficSignal[]) => {
  const batch = createTrafficLights(signals);
  const mesh = (name: string) => batch.group.getObjectByName(`world:traffic-lights:${name}`) as THREE.InstancedMesh;
  const read = (name: 'aHeads' | 'aWalk', index: number) => {
    const attribute = mesh('masts').geometry.getAttribute(name);
    return { aspect: attribute.getX(index), previous: attribute.getY(index), fade: attribute.getZ(index) };
  };
  return { batch, masts: mesh('masts'), glows: mesh('glows'), heads: (index: number) => read('aHeads', index), walk: (index: number) => read('aWalk', index) };
};

describe('createTrafficLights', () => {
  it('builds an empty, harmless batch when there is nothing to signal', () => {
    const batch = createTrafficLights([]);
    expect(batch.group.children).toHaveLength(0);
    expect(() => batch.update(12)).not.toThrow();
    expect(() => batch.setNight(1)).not.toThrow();
  });

  it('draws every mast, poles, heads and lenses, as one instance of one mesh, and its glows as another', () => {
    const signals = junction();
    const { batch, masts, glows } = build(signals);
    expect(batch.group.children).toHaveLength(2);
    expect([masts.count, glows.count]).toEqual([2, 2]);
    // Both are told what to show by the same attributes, written once.
    for (const name of ['aHeads', 'aWalk']) {
      expect(glows.geometry.getAttribute(name)).toBe(masts.geometry.getAttribute(name));
    }
    masts.geometry.computeBoundingBox();
    const { min, max } = masts.geometry.boundingBox!;
    expect(min.y).toBeCloseTo(0, 5);
    expect(max.y).toBeCloseTo(SIGNAL_TOP, 1);
    // Nothing of it reaches out over the lane beside a metre-wide island.
    expect(Math.max(-min.x, max.x)).toBeLessThan(0.55);
  });

  it('hangs a head each way along the street and a walk signal each way across it', () => {
    const { glows } = build([signal()]);
    const out = glows.geometry.getAttribute('aOut');
    const part = glows.geometry.getAttribute('aPart');
    const faces = new Map<string, Set<number>>();
    for (let index = 0; index < out.count; index += 1) {
      const key = `${Math.round(out.getX(index)) + 0},${Math.round(out.getY(index)) + 0}`;
      faces.set(key, (faces.get(key) ?? new Set()).add(part.getX(index)));
    }
    expect([...faces.keys()].sort()).toEqual(['-1,0', '0,-1', '0,1', '1,0']);
    expect(faces.get('0,1')!.size).toBe(3);
    expect(faces.get('0,-1')!.size).toBe(3);
    expect(faces.get('1,0')!.size).toBe(2);
    expect(faces.get('-1,0')!.size).toBe(2);
  });

  it('shows each street its aspect and the walkers across it the other, and tells of each change', () => {
    const signals = junction();
    const { batch, heads, walk } = build(signals);
    const changed: TrafficSignal[] = [];
    batch.update(1, (which) => changed.push(which));
    expect(changed).toEqual(signals);
    expect([heads(0).aspect, walk(0).aspect]).toEqual([GREEN, RED]);
    expect([heads(1).aspect, walk(1).aspect]).toEqual([RED, GREEN]);
    // Not told again while it shows what it did: what the light baked round it is recoloured by.
    batch.update(2, (which) => changed.push(which));
    expect(changed).toHaveLength(2);
    batch.update(SIGNAL_CYCLE_SECONDS / 2 + 1, (which) => changed.push(which));
    expect(changed).toHaveLength(4);
    expect([heads(0).aspect, walk(0).aspect]).toEqual([RED, GREEN]);
  });

  it('tells of a walk signal that changes while the heads do not', () => {
    const { batch, heads, walk } = build([signal({ group: 1 })]);
    batch.update(1);
    expect(walk(0).aspect).toBe(GREEN);
    let changes = 0;
    batch.update(SIGNAL_GREEN_SECONDS - 1, () => { changes += 1; });
    expect(changes).toBe(1);
    expect([heads(0).aspect, walk(0).aspect]).toEqual([RED, RED]);
  });

  it('switches the lens at once and fades the light on its own housing', () => {
    const { batch, heads } = build(junction());
    // A rebuild painting it mid-red shows red, not a fade it never made.
    batch.update(SIGNAL_GREEN_SECONDS + SIGNAL_AMBER_SECONDS + 5);
    expect(heads(0)).toMatchObject({ aspect: RED, fade: 1 });
    batch.update(SIGNAL_CYCLE_SECONDS + SIGNAL_LIGHT_FADE_SECONDS / 2);
    expect(heads(0)).toMatchObject({ aspect: GREEN, previous: RED });
    expect(heads(0).fade).toBeCloseTo(0.5, 2);
    batch.update(SIGNAL_CYCLE_SECONDS + SIGNAL_LIGHT_FADE_SECONDS + 0.01);
    expect(heads(0).fade).toBe(1);
  });

  it('glows at night only', () => {
    const { batch, glows } = build(junction());
    batch.setNight(0);
    expect(glows.visible).toBe(false);
    batch.setNight(1);
    expect(glows.visible).toBe(true);
    expect((glows.material as THREE.ShaderMaterial).blending).toBe(THREE.AdditiveBlending);
  });

  it('keeps a mast that is knocked over dark, and lights it again when asked', () => {
    const { batch, heads, walk } = build(junction());
    batch.update(0);
    batch.setLit(0, false);
    expect([heads(0).aspect, walk(0).aspect]).toEqual([-1, -1]);
    // Advancing the clock must not light it again.
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    expect([heads(0).aspect, walk(0).aspect]).toEqual([-1, -1]);
    expect(heads(1).aspect).toBe(GREEN);
    batch.setLit(0, true);
    batch.update(SIGNAL_CYCLE_SECONDS / 2);
    expect(heads(0).aspect).toBe(RED);
  });
});

describe('walkFigures', () => {
  it('puts a standing and a walking figure side by side, lit against dark glass', () => {
    const { data, width, height } = walkFigures().image;
    expect(width).toBe(height * 2);
    const pixel = (figure: number, x: number, y: number) => (data as Uint8Array)[(y * width + figure * height + x) * 4];
    const cells = Array.from({ length: height * height }, (_, index) => [index % height, Math.floor(index / height)]);
    for (const figure of [0, 1]) {
      const values = cells.map(([x, y]) => pixel(figure, x, y));
      expect(Math.max(...values)).toBe(255);
      expect(Math.min(...values)).toBeLessThan(60);
    }
    expect(cells.some(([x, y]) => pixel(0, x, y) !== pixel(1, x, y))).toBe(true);
  });
});
