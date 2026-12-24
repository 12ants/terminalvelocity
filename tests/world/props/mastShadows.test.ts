import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { LightShadowSource } from '@/world/props/lightShadows';
import { createMastShadows, planMastShadows } from '@/world/props/mastShadows';
import type { TrafficSignal } from '@/world/roads/trafficLights';

const mast: TrafficSignal = { id: 'mast', x: 0, z: 0, y: 0, yaw: 0, offsetSeconds: 0, stops: [] };
const lamp = (id: string, x: number, lightY = 8, radius = 21): LightShadowSource => ({ id, x, z: 0, lightY, poolX: x, poolZ: 0, radius });

describe('planMastShadows', () => {
  it('lays a shadow away from each of the two lamps that light the mast most', () => {
    const shadows = planMastShadows([mast], [lamp('far', 15), lamp('near', -6), lamp('middle', 10), lamp('away', 60)]);
    expect(shadows.map((shadow) => shadow.lamp)).toEqual(['near', 'middle']);
    expect([shadows[0].dirX, shadows[1].dirX]).toEqual([1, -1]);
    expect(shadows[0].strength).toBeGreaterThan(shadows[1].strength);
  });

  it('is as long as the light throws it, and ends under a lamp no higher than the mast', () => {
    const [high] = planMastShadows([mast], [lamp('high', 6, 12)]);
    expect(high.length).toBeCloseTo((6 * 4.2) / (12 - 4.2), 5);
    const [low] = planMastShadows([mast], [lamp('low', 6, 4)]);
    expect(Number.isFinite(low.length)).toBe(true);
    expect(low.length).toBeLessThan(15);
  });
});

describe('createMastShadows', () => {
  const batch = () => {
    const built = createMastShadows(planMastShadows([mast], [lamp('a', -6), lamp('b', 6)]), (x) => x * 0.1);
    return { ...built, mesh: built.group.children[0] as THREE.InstancedMesh };
  };

  it('is drawn by night only, in one draw', () => {
    const { group, mesh, setNight } = batch();
    expect(group.children).toHaveLength(1);
    expect(mesh.visible).toBe(false);
    setNight(1);
    expect(mesh.visible).toBe(true);
    setNight(0);
    expect(mesh.visible).toBe(false);
  });

  it('lies along the slope of the street, from the foot of the mast', () => {
    const { mesh } = batch();
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    const foot = new THREE.Vector3(0, 0, 0).applyMatrix4(matrix);
    const end = new THREE.Vector3(1, 0, 0).applyMatrix4(matrix);
    expect(foot.y).toBeLessThan(0.1);
    expect(end.x).toBeGreaterThan(1);
    expect(end.y - foot.y).toBeCloseTo(end.x * 0.1, 4);
  });

  it('goes with the mast, or with the lamp that threw it', () => {
    const { mesh, setDisabled } = batch();
    const strength = (index: number) => mesh.geometry.getAttribute('aShadow').getW(index);
    setDisabled('a');
    expect(strength(0)).toBe(0);
    expect(strength(1)).toBeGreaterThan(0);
    setDisabled('mast');
    expect(strength(1)).toBe(0);
  });
});
