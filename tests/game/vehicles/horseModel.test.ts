import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';

import { createHorseModel, solveLeg, type HorseModel } from '@/game/vehicles/horseModel';
import { SEAT_HEIGHT } from '@/game/player/riderPose';

/** The shipped file's skeleton: the pose is worked out from its joints, so it is those a
 * test has to stand on. */
function shippedBones(): THREE.Object3D {
  const file = readFileSync('src/assets/models/animals/horse.glb');
  const json = JSON.parse(file.subarray(20, 20 + file.readUInt32LE(12)).toString('utf8')) as {
    nodes: Array<{ name: string; translation?: [number, number, number]; children?: number[] }>;
    scenes: Array<{ nodes: number[] }>;
  };
  const build = (index: number): THREE.Object3D => {
    const node = json.nodes[index];
    const bone = new THREE.Bone();
    bone.name = node.name;
    if (node.translation) bone.position.set(...node.translation);
    for (const child of node.children ?? []) bone.add(build(child));
    return bone;
  };
  const scene = new THREE.Group();
  for (const root of json.scenes[0].nodes) scene.add(build(root));
  return scene;
}

const height = (model: HorseModel, name: string) => {
  model.group.updateMatrixWorld(true);
  return new THREE.Vector3().setFromMatrixPosition(model.group.getObjectByName(name)!.matrixWorld).y;
};

describe('solveLeg', () => {
  it('puts the end where it is asked, bent the way it is asked', () => {
    const target = { x: -0.7, y: 0.1 };
    for (const bend of [1, -1] as const) {
      const { upper, lower } = solveLeg(target, 0.4, 0.4, bend);
      const joint = { x: Math.cos(upper) * 0.4, y: Math.sin(upper) * 0.4 };
      expect(joint.x + Math.cos(lower) * 0.4).toBeCloseTo(target.x, 6);
      expect(joint.y + Math.sin(lower) * 0.4).toBeCloseTo(target.y, 6);
      expect(Math.sign(joint.y - target.y / 2)).toBe(bend);
    }
  });

  it('straightens toward what is out of reach rather than breaking', () => {
    const { upper, lower } = solveLeg({ x: -2, y: 0 }, 0.4, 0.4, 1);
    expect(upper).toBeCloseTo(Math.PI, 1);
    expect(lower).toBeCloseTo(Math.PI, 1);
  });
});

describe('the horse model', () => {
  let model: HorseModel;
  beforeAll(() => { model = createHorseModel(shippedBones()); });

  it('stands with all four hooves on the ground and its back where a rider expects it', () => {
    for (let tick = 0; tick < 60; tick += 1) model.update(1 / 60, { speed: 0, turning: 0, ridden: true, watch: null }, 0.1);
    // A hoof's bone is its toe, a few centimetres up inside the hoof.
    for (const leg of ['LFtip', 'RFtip', 'LHtip', 'RHtip']) expect(Math.abs(height(model, leg)), leg).toBeLessThan(0.08);
    expect(model.seat(new THREE.Vector3()).y).toBeCloseTo(SEAT_HEIGHT, 1);
  });

  it.each([1.6, 4.2, 8.5, 15])('never puts a hoof through the ground at %f m/s', (speed) => {
    let lowest = Infinity;
    let highest = -Infinity;
    for (let tick = 0; tick < 240; tick += 1) {
      model.update(1 / 60, { speed, turning: 0, ridden: true, watch: null }, 0.1);
      if (tick < 60) continue;
      for (const leg of ['LFtip', 'RFtip', 'LHtip', 'RHtip']) {
        lowest = Math.min(lowest, height(model, leg));
        highest = Math.max(highest, height(model, leg));
      }
    }
    expect(lowest).toBeGreaterThan(-0.04);
    expect(highest).toBeGreaterThan(0.1);
  });

  it('lies on its side when dead, and stands again for the next horse it is', () => {
    model.lie(1);
    expect(height(model, 'body')).toBeLessThan(0.6);
    for (const leg of ['LFtip', 'RFtip', 'LHtip', 'RHtip']) expect(Math.abs(height(model, leg)), leg).toBeLessThan(0.7);
    model.update(1 / 60, { speed: 0, turning: 0, ridden: false, watch: null }, 0.1);
    expect(height(model, 'body')).toBeGreaterThan(0.9);
  });
});
