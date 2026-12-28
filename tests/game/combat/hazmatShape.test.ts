import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { gltfLoader } from '@/game/gltfLoaders';
import { ENEMY_SPECS } from '@/game/combat/enemies';
import { hazmatShapeFrom, poseHazmat } from '@/game/combat/hazmatShape';
import { EYE_CORNERS, type NightShape } from '@/game/combat/nightShapes';
import { createAnimalPose } from '@/game/wildlife/animalPose';
import { writeAnimal } from '@/game/wildlife/wildlifeLayer';

let shape: NightShape;
beforeAll(async () => {
  const file = readFileSync('src/assets/models/props/hazmat.glb');
  const { scene } = await gltfLoader().parseAsync(new Uint8Array(file).buffer, '');
  shape = hazmatShapeFrom(scene);
});

const boxOf = (positions: ArrayLike<number>, from = 0, to = positions.length / 3) => {
  const box = new THREE.Box3();
  for (let c = from; c < to; c += 1) box.expandByPoint(new THREE.Vector3(positions[c * 3], positions[c * 3 + 1], positions[c * 3 + 2]));
  return box;
};

describe('the hazmat man', () => {
  it('stands on the ground at his height, every joint with corners and its eyes to match', () => {
    const { body, eyes } = shape;
    const box = boxOf(body.positions);
    expect(box.min.y).toBeCloseTo(0, 1);
    expect(box.max.y).toBeCloseTo(ENEMY_SPECS.hazmat.height, 1);
    for (const { from, to } of body.parts) expect(to - from).toBeGreaterThan(10);
    expect(Math.max(...body.index)).toBeLessThan(body.positions.length / 3);
    expect(eyes.positions.length / 3).toBe(EYE_CORNERS);
    expect(eyes.parts.map(({ name, parent, pivot }) => ({ name, parent, pivot })))
      .toEqual(body.parts.map(({ name, parent, pivot }) => ({ name, parent, pivot })));
  });

  it('has a left and a right alike: no corner of one limb given to the other', () => {
    const { parts, positions } = shape.body;
    const box = (name: string) => { const part = parts.find((each) => each.name === name)!; return boxOf(positions, part.from, part.to); };
    for (const limb of ['arm', 'leg']) {
      for (const end of ['', 'Low']) {
        const [left, right] = [box(`${limb}L${end}`), box(`${limb}R${end}`)];
        expect(left.min.x).toBeGreaterThanOrEqual(0);
        expect(right.max.x).toBeLessThanOrEqual(0);
        expect(Math.abs(left.max.x + right.min.x)).toBeLessThan(0.05);
        expect(Math.abs(left.min.y - right.min.y)).toBeLessThan(0.05);
      }
    }
  });

  it('reaches out ahead when it comes, and keeps its boots by the ground', () => {
    const { body } = shape;
    const pose = createAnimalPose(body);
    const positions = new Float32Array(body.positions.length);
    const stand = (speed: number, walked: number) => {
      poseHazmat(body, { speed, walked, clock: 0, id: 1, strike: 0, coming: speed > 0 }, pose);
      writeAnimal(body, pose, new THREE.Matrix4().makeTranslation(0, pose.lift, 0), positions, new Float32Array(body.normals.length), 0);
      return boxOf(positions);
    };
    const still = stand(0, 0).max.z;
    for (let walked = 0; walked < 4; walked += 0.1) {
      const box = stand(ENEMY_SPECS.hazmat.sprintSpeed, walked);
      expect(box.max.z).toBeGreaterThan(still + 0.15);
      expect(Math.abs(box.min.y)).toBeLessThan(0.15);
    }
  });
});
