import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { resolveCharacterMovement } from '@/physics/characterController';
import { createPropLayer } from '@/physics/propLayer';
import { createBody } from '@/physics/rigidBody';
import { box, CATEGORY_PROPS, collider } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import type { WorldProp } from '@/world/props/propRegistry';
import { pitchEquipmentProps } from '@/world/props/registerWorldProps';
import { createPitchEquipmentGroup, type StandingEquipment } from '@/world/terrain/sportsPitches';

const GROUND = 3;
const WALKER = 0.42;
/** Turned, so that a yaw of the wrong sign shows. */
const YAW = 0.6;

const item = (kind: StandingEquipment['kind'], width: number): StandingEquipment => ({ kind, x: 20, y: GROUND, z: -8, yaw: YAW, width });

function propsOf(goals: StandingEquipment[], hoops: StandingEquipment[]): WorldProp[] {
  const equipment = { goals, nets: [], hoops };
  return pitchEquipmentProps(createPitchEquipmentGroup(equipment)!, equipment, 0, 0);
}

function standing(props: WorldProp[]) {
  const world = createPhysicsWorld({ gravity: 0 });
  const layer = createPropLayer(world);
  layer.setProps(props);
  layer.update(new THREE.Vector3());
  /** A point `out` in front of the item (into the pitch) and `across` it. */
  const at = (out: number, across: number) => ({
    x: 20 + Math.cos(YAW) * out - Math.sin(YAW) * across,
    z: -8 + Math.sin(YAW) * out + Math.cos(YAW) * across,
  });
  /** Walks from one such point to another, and says where that ended, in the same terms. */
  const walk = (from: [number, number], to: [number, number]) => {
    let { x, z } = at(...from);
    for (let step = 1; step <= 200; step += 1) {
      const a = at(...from);
      const b = at(...to);
      const next = resolveCharacterMovement(
        world, GROUND, x + (b.x - a.x) / 200, z + (b.z - a.z) / 200, WALKER, 0.85, CATEGORY_PROPS, 0.85, false,
      );
      x = next.x;
      z = next.z;
    }
    const dx = x - 20;
    const dz = z + 8;
    return { out: Math.cos(YAW) * dx + Math.sin(YAW) * dz, across: -Math.sin(YAW) * dx + Math.cos(YAW) * dz };
  };
  return { world, layer, at, walk };
}

describe('pitchEquipmentProps', () => {
  it('lets a walker in at a goal\'s mouth and stops them at its nets', () => {
    const { walk } = standing(propsOf([item('soccer-goal', 7.32)], []));
    const inside = walk([4, 1], [-5, 1]).out;
    expect(inside).toBeLessThan(-0.5);
    expect(inside).toBeGreaterThan(-1.6 + WALKER - 0.01);
    expect(walk([-5, 1], [4, 1]).out).toBeLessThan(-1.6 - WALKER + 0.01);
    expect(walk([-0.8, 7], [-0.8, 0]).across).toBeGreaterThan(3.66 + WALKER - 0.01);
    expect(walk([-0.8, -7], [-0.8, 0]).across).toBeLessThan(-3.66 - WALKER + 0.01);
  });

  it('stops a walker at a basket\'s pole, not under its board', () => {
    const { walk } = standing(propsOf([], [item('basketball-hoop', 1.8)]));
    expect(walk([4, 0], [-4, 0]).out).toBeGreaterThan(WALKER);
    expect(walk([4, 0.75], [-4, 0.75]).out).toBeCloseTo(-4, 1);
  });

  it('puts a basket\'s boxes where its board and ring are drawn', () => {
    const [hoop] = propsOf([], [item('basketball-hoop', 1.8)]);
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), hoop.yaw);
    const drawn = new THREE.Matrix4();
    hoop.parts.forEach(({ mesh, index }, part) => {
      mesh.getMatrixAt(index, drawn);
      const centre = hoop.colliders[part].offset.clone().applyQuaternion(turn).add(hoop.position);
      expect(centre.distanceTo(new THREE.Vector3().setFromMatrixPosition(drawn))).toBeLessThan(1e-4);
    });
    expect(hoop.parts).toHaveLength(3);
  });

  it.each([
    ['goal', propsOf([item('soccer-goal', 7.32)], [])],
    ['hoop', propsOf([], [item('basketball-hoop', 1.8)])],
  ] as const)('is knocked over by a car: %s', (_kind, props) => {
    for (const [speed, falls] of [[1, 0], [14, 1]] as const) {
      const { world, layer, at } = standing([...props]);
      const from = at(-7, 0);
      const car = createBody({
        id: 'car',
        mass: 1500,
        colliders: [collider(box(2, 0.6, 1), new THREE.Vector3(0, 0.8, 0))],
        position: new THREE.Vector3(from.x, GROUND, from.z),
        quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -YAW),
      });
      car.linearVelocity.set(Math.cos(YAW) * speed, 0, Math.sin(YAW) * speed);
      world.addBody(car);
      for (let step = 0; step < 60 * (9 / speed); step += 1) world.step(1 / 60);
      layer.sync(1);
      expect(layer.dislodgedCount(), `${speed} m/s`).toBe(falls);
    }
  });
});
