import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createPropLayer } from '@/physics/propLayer';
import { createBody } from '@/physics/rigidBody';
import { box, collider } from '@/physics/types';
import { createPhysicsWorld } from '@/physics/world';
import { railingProps } from '@/world/props/registerWorldProps';
import { RAILING_HEIGHT, type RailingLook, type RailingSection } from '@/world/roads/bridgeRailings';
import { createRailingBatches, GUARDRAIL_POST_HEIGHT, postsOf, railingCells } from '@/world/roads/railingMeshes';

const tall: RailingLook = { style: 'railing', height: 1, tone: 1, beams: 1 };
const guardrail = (beams: 1 | 2): RailingLook => ({ style: 'guardrail', height: 1, tone: 0, beams });

/** A section from (x, 0) three metres along +x, climbing `rise` over it, at full height. */
const section = (x: number, rise = 0, z = 5): RailingSection => ({
  a: { x, y: 4, z, height: RAILING_HEIGHT },
  b: { x: x + 3, y: 4 + rise, z, height: RAILING_HEIGHT },
});

function instanceBox(mesh: THREE.InstancedMesh, index: number): THREE.Box3 {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!.clone().applyMatrix4(matrix);
}

function mesh(group: THREE.Object3D, name: string): THREE.InstancedMesh {
  return group.getObjectByName(`world:railings:${name}`) as THREE.InstancedMesh;
}

describe('createRailingBatches', () => {
  it('builds a tall railing as one panel a section, see-through, following the deck up a slope', () => {
    const { railing: batch, guardrail: none } = createRailingBatches([{ id: 'deck', look: tall, sections: [section(0, 0.15)] }]);
    expect(none).toBeNull();
    const panels = mesh(batch!.group, 'panels');
    expect(panels.count).toBe(1);
    const box = instanceBox(panels, 0);
    expect(box.getCenter(new THREE.Vector3()).x).toBeCloseTo(1.5, 1);
    // A metre over the deck (the look's own height), and thinner than it is long or tall.
    expect(box.max.y - (4 + 0.15)).toBeCloseTo(1, 1);
    expect(box.max.z - box.min.z).toBeLessThan(0.2);
    // Rails with air between them, for the water behind to show: seen from the side, most of
    // its height has nothing in it but the posts.
    const position = panels.geometry.getAttribute('position');
    const index = panels.geometry.getIndex()!;
    const covered = new Set<number>();
    for (let at = 0; at < index.count; at += 3) {
      const corners = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, index.getX(at + k)));
      if (Math.max(...corners.map(({ z }) => z)) - Math.min(...corners.map(({ z }) => z)) < 0.9) continue;
      const low = Math.min(...corners.map(({ y }) => y));
      const high = Math.max(...corners.map(({ y }) => y));
      for (let step = 0; step < 100; step += 1) if ((step + 0.5) / 100 - 0.5 > low && (step + 0.5) / 100 - 0.5 < high) covered.add(step);
    }
    expect(covered.size).toBeGreaterThan(5);
    expect(covered.size).toBeLessThan(25);
  });

  it('draws a guardrail\'s second beam only on a road given two', () => {
    const one = createRailingBatches([{ id: 'a', look: guardrail(1), sections: [section(0)] }]).guardrail!;
    const two = createRailingBatches([{ id: 'b', look: guardrail(2), sections: [section(0)] }]).guardrail!;
    const scaleOf = (batch: typeof one, slot: number) => {
      const matrix = new THREE.Matrix4();
      mesh(batch.group, 'beams').getMatrixAt(slot, matrix);
      return new THREE.Vector3().setFromMatrixScale(matrix).length();
    };
    expect(mesh(one.group, 'beams').count).toBe(2);
    expect(scaleOf(one, 1)).toBe(0);
    expect(scaleOf(two, 1)).toBeGreaterThan(0);
    const post = instanceBox(mesh(one.group, 'posts'), 0);
    expect(post.max.y - 4).toBeCloseTo(GUARDRAIL_POST_HEIGHT, 1);
  });

  it('scales a section down with the fade at the end of a ramp', () => {
    const low: RailingSection = { a: { x: 0, y: 1, z: 0, height: RAILING_HEIGHT / 2 }, b: { x: 3, y: 1, z: 0, height: RAILING_HEIGHT / 2 } };
    const panels = mesh(createRailingBatches([{ id: 'r', look: tall, sections: [low] }]).railing!.group, 'panels');
    expect(instanceBox(panels, 0).max.y - 1).toBeCloseTo(0.5, 1);
  });

  it('slants a section that comes down to its end, in one line, with no foot in the air', () => {
    const last: RailingSection = { a: { x: 0, y: 1, z: 0, height: RAILING_HEIGHT }, b: { x: 3, y: 1, z: 0, height: RAILING_HEIGHT / 2 } };
    const panels = mesh(createRailingBatches([{ id: 'r', look: tall, sections: [last] }]).railing!.group, 'panels');
    const matrix = new THREE.Matrix4();
    /** The height over the deck of a panel's top or foot at either end of it: the run is the box's z. */
    const at = (index: number, y: number, z: number) => {
      panels.getMatrixAt(index, matrix);
      return new THREE.Vector3(0, y, z).applyMatrix4(matrix).y - 1;
    };
    expect(at(0, 0.5, -0.5)).toBeCloseTo(1, 6);
    expect(at(0, 0.5, 0.5)).toBeCloseTo(0.5, 6);
    for (const end of [-0.5, 0.5]) expect(at(0, -0.5, end)).toBeLessThan(0);
  });
});

describe('railingCells', () => {
  it('files a long road\'s sections by where they stand, each once', () => {
    const sections = Array.from({ length: 200 }, (_, index) => section(index * 3));
    const cells = railingCells([
      { id: 'motorway', look: guardrail(2), sections },
      { id: 'bridge', look: tall, sections: [section(6)] },
    ]);
    expect(cells.length).toBe(4);
    expect(cells.flat().filter(({ id }) => id === 'motorway').flatMap((entry) => entry.sections)).toEqual(sections);
    expect(cells[0].map(({ id }) => id)).toEqual(['motorway', 'bridge']);
    for (const cell of cells) {
      const xs = cell.flatMap((entry) => entry.sections.map(({ a }) => a.x));
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(200);
    }
  });
});

describe('railingProps', () => {
  it('makes one breakable prop per section, in the pieces it falls apart into', () => {
    const { railing: walls, guardrail: rails } = createRailingBatches([
      { id: 'a', look: tall, sections: [section(0), section(3)] },
      { id: 'b', look: guardrail(2), sections: [section(0, 0, -5)] },
    ]);
    const wallProps = railingProps(walls!, 0, 0);
    expect(wallProps.map((prop) => prop.kind)).toEqual(['railing', 'railing']);
    expect(wallProps[0].pieces!.map((piece) => piece.id)).toEqual(['panel']);
    expect(wallProps[0].pieces![0].parts.map((part) => [part.mesh.name, part.index])).toEqual([['world:railings:panels', 0]]);
    expect(wallProps[1].pieces![0].parts.map((part) => [part.mesh.name, part.index])).toEqual([['world:railings:panels', 1]]);
    const [rail] = railingProps(rails!, 0, 0);
    expect(rail.pieces!.map((piece) => piece.id)).toEqual(['post', 'beams']);
    expect(rail.pieces![1].parts).toHaveLength(2);
    expect(rail.colliders).toHaveLength(3);
    expect(new Set(wallProps.map((prop) => prop.id)).size).toBe(2);
  });

  it('gives way to a car at about 25 km/h, and holds one at 18', () => {
    const struck = (speed: number) => {
      const world = createPhysicsWorld();
      const layer = createPropLayer(world);
      const { railing: walls } = createRailingBatches([{ id: 'a', look: tall, sections: [{ a: { x: -1.5, y: 0, z: 0, height: RAILING_HEIGHT }, b: { x: 1.5, y: 0, z: 0, height: RAILING_HEIGHT } }] }]);
      layer.setProps(railingProps(walls!, 0, 0));
      layer.update(new THREE.Vector3());
      const car = createBody({
        id: 'car', mass: 1500, neverSleep: true,
        colliders: [collider(box(0.9, 0.6, 2), new THREE.Vector3(0, 0.8, 0))],
        position: new THREE.Vector3(0, 0, -2.3),
      });
      car.linearVelocity.set(0, 0, speed);
      world.addBody(car);
      for (let step = 0; step < 60; step += 1) {
        world.step(1 / 60);
        layer.sync();
      }
      return layer.dislodgedCount();
    };
    expect(struck(7)).toBe(1);
    expect(struck(5)).toBe(0);
  });
});

describe('postsOf', () => {
  /** Sections one after another along +x, of these lengths. */
  const run = (lengths: readonly number[], from = 0) => {
    let x = from;
    return lengths.map((length): RailingSection => {
      const a = { x, y: 0, z: 0, height: RAILING_HEIGHT };
      x += length;
      return { a, b: { ...a, x } };
    });
  };

  it('stands one to a section, but no bunch of them round a corner', () => {
    expect(postsOf(run([3, 3, 3]))).toEqual([true, true, true]);
    expect(postsOf(run([3, 0.4, 0.4, 0.4, 0.4, 3, 3]))).toEqual([true, true, false, false, true, false, true]);
  });

  it('has no ends to its beams, which the next section hides, and a flat far model', () => {
    const beams = mesh(createRailingBatches([{ id: 'ramp', look: guardrail(1), sections: run([3, 3]) }]).guardrail!.group, 'beams');
    expect(beams.geometry.getAttribute('position').count / 3).toBe(20);
    beams.geometry.computeBoundingBox();
    expect(beams.geometry.boundingBox!.getSize(new THREE.Vector3()).toArray().map((side) => Math.round(side * 1e6) / 1e6)).toEqual([1, 1, 1]);
    expect(beams.userData.farModel.geometry.index.count / 3).toBe(6);
  });

  it('starts every run of railing with one', () => {
    expect(postsOf([...run([0.5]), ...run([0.5], 2)])).toEqual([true, true]);
  });

  it('leaves the beams as they were', () => {
    const { guardrail: batch } = createRailingBatches([{ id: 'ramp', look: guardrail(1), sections: run([3, 0.4, 0.4]) }]);
    const posts = [0, 1, 2].map((index) => instanceBox(mesh(batch!.group, 'posts'), index).getSize(new THREE.Vector3()).y);
    expect(posts.map((height) => height > 0.5)).toEqual([true, true, false]);
    expect(instanceBox(mesh(batch!.group, 'beams'), 4).getSize(new THREE.Vector3()).x).toBeCloseTo(0.4, 1);
    // And one without a post is still knocked down.
    expect(railingProps(batch!, 0, 0).map(({ pieces }) => pieces?.length)).toEqual([2, 2, 1]);
  });
});
