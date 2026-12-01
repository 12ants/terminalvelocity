import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { BLOB_BALL, createBallModel, PILL_BALL } from '@/game/player/ballModel';
import { BALL } from '@/game/gameplayConfig';
import { createPersonModel, PERSON_COLOR } from '@/game/player/personModel';

describe('the ball model', () => {
  it('wears the pill\'s colour and fades with it, while the blob\'s is opaque', () => {
    const pill = createBallModel(PILL_BALL);
    expect(pill.materials[0].color.getHex()).toBe(PERSON_COLOR);
    for (const material of pill.materials) expect(material).toMatchObject({ transparent: true, opacity: 0, flatShading: true });
    const blob = createBallModel(BLOB_BALL);
    for (const material of blob.materials) expect(material.transparent).toBe(false);
  });

  it('grows from the ground up, and is hidden until it has', () => {
    const ball = createBallModel(PILL_BALL);
    expect(ball.group.visible).toBe(false);
    ball.setScale(1);
    expect(ball.group.visible).toBe(true);
    const box = new THREE.Box3().setFromObject(ball.group);
    expect(box.min.y).toBeGreaterThan(-0.05);
    expect(box.max.y).toBeLessThan(2 * BALL.radius + 0.05);
    ball.setScale(0.5);
    expect(new THREE.Box3().setFromObject(ball.group).min.y).toBeGreaterThan(-0.05);
  });

  it('carries hoops that turn with the roll, so the spin reads', () => {
    const ball = createBallModel(PILL_BALL);
    ball.setScale(1);
    const hoop = ball.group.getObjectsByProperty('name', 'person:ball:hoop')[0];
    const before = hoop.getWorldQuaternion(new THREE.Quaternion());
    ball.setRoll(1);
    ball.group.updateMatrixWorld(true);
    expect(hoop.getWorldQuaternion(new THREE.Quaternion()).angleTo(before)).toBeCloseTo(1, 5);
  });

  it('leaves the pill\'s figure under its group, apart from the ball, so the two scale apart', () => {
    const { group, figure } = createPersonModel();
    expect(figure.parent).toBe(group);
    expect(group.getObjectByName('person:body')!.parent).toBe(figure);
    expect(group.getObjectByName('person:visor')!.parent).toBe(figure);
  });
});
