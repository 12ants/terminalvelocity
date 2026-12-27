import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createPropLayer } from '@/physics/propLayer';
import { createPhysicsWorld } from '@/physics/world';
import { createBody, wakeBody } from '@/physics/rigidBody';
import { propProfile, smallFurnitureColliders, streetLightColliders } from '@/world/props/propProfiles';
import { box, collider } from '@/physics/types';
import { createPropRegistry, type WorldProp } from '@/world/props/propRegistry';

function instancedMesh(count: number): THREE.InstancedMesh {
  return new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial(), count);
}

/** One lamp post, with a single rendered part standing at its own mid-height. */
function lampProp(id: string, x: number, z: number): WorldProp {
  const mesh = instancedMesh(1);
  mesh.setMatrixAt(0, new THREE.Matrix4().makeTranslation(x, 2.3, z));
  return {
    id,
    kind: 'street-light',
    position: new THREE.Vector3(x, 0, z),
    yaw: 0,
    colliders: streetLightColliders(),
    parts: [{ mesh, index: 0, local: new THREE.Matrix4().makeTranslation(0, 2.3, 0) }],
  };
}

function partPosition(prop: WorldProp): THREE.Vector3 {
  const matrix = new THREE.Matrix4();
  prop.parts[0].mesh.getMatrixAt(prop.parts[0].index, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix);
}

/** A car-shaped body aimed down +z at `speed`. */
function striker(z: number, speed: number) {
  const body = createBody({
    id: 'car',
    mass: 1250,
    colliders: [collider(box(1, 0.6, 2), new THREE.Vector3(0, 0.8, 0))],
    position: new THREE.Vector3(0, 0, z),
    neverSleep: true,
  });
  body.linearVelocity.set(0, 0, speed);
  return body;
}

/** A lamp that breaks into a base left standing, a column and a head, each its own mesh. */
function piecedLamp(id: string, x: number, z: number) {
  const mesh = (name: string, y: number) => {
    const part = instancedMesh(1);
    part.name = name;
    part.setMatrixAt(0, new THREE.Matrix4().makeTranslation(x, y, z));
    return part;
  };
  const base = mesh('base', 0.2);
  const column = mesh('column', 2.5);
  const head = mesh('head', 4.6);
  const registry = createPropRegistry();
  registry.add({
    id, kind: 'street-light', x, y: 0, z, yaw: 0,
    colliders: streetLightColliders(),
    parts: [{ mesh: base, index: 0, slot: 0 }, { mesh: column, index: 0, slot: 0 }, { mesh: head, index: 0, slot: 0 }],
    pieces: [
      { name: 'base', parts: [{ mesh: 'base' }], origin: new THREE.Vector3(0, 0.2, 0), colliders: [], stays: true },
      { name: 'column', parts: [{ mesh: 'column' }], origin: new THREE.Vector3(0, 2.5, 0), colliders: [collider(box(0.09, 2.1, 0.09))] },
      {
        name: 'head', parts: [{ mesh: 'head' }], origin: new THREE.Vector3(0, 4.6, 0),
        colliders: [collider(box(0.2, 0.1, 0.2))], kick: { along: 1.5, up: 1, spin: 3 },
      },
    ],
  });
  const [prop] = registry.finalize();
  return { prop, base, column, head };
}

function instanceY(mesh: THREE.InstancedMesh): number {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(0, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix).y;
}

function crash(world: ReturnType<typeof createPhysicsWorld>, layer: ReturnType<typeof createPropLayer>) {
  world.addBody(striker(-2.2, 14));
  for (let step = 0; step < 150; step += 1) {
    world.step(1 / 60);
    layer.sync();
  }
}

describe('a prop that breaks into pieces', () => {
  it('is replaced by a body for each of its moving pieces', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([piecedLamp('a', 0, 0).prop]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    const ids = world.bodies().map((body) => body.id);
    expect(ids).toContain('prop:a#column');
    expect(ids).toContain('prop:a#head');
    expect(ids).not.toContain('prop:a');
    expect(ids).not.toContain('prop:a#base');
    expect(layer.dislodgedCount()).toBe(1);
  });

  it('leaves the base standing where it was and brings the head down', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    const { prop, base, head } = piecedLamp('a', 0, 0);
    layer.setProps([prop]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    expect(instanceY(base)).toBeCloseTo(0.2, 6);
    expect(instanceY(head)).toBeLessThan(2);
  });

  it('comes back as its pieces, where they lay, after a rebuild', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([piecedLamp('a', 0, 0).prop]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    for (let step = 0; step < 240; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }
    const fresh = piecedLamp('a', 0, 0);
    layer.setProps([fresh.prop]);
    layer.update(new THREE.Vector3());
    const ids = world.bodies().map((body) => body.id);
    expect(ids).not.toContain('prop:a');
    const column = world.bodies().find((body) => body.id === 'prop:a#column');
    expect(column?.type).toBe('dynamic');
    expect(column?.sleeping).toBe(true);
    expect(instanceY(fresh.head)).toBeLessThan(2);
    expect(instanceY(fresh.base)).toBeCloseTo(0.2, 6);
  });

  it('does not stand back up when the world is rebuilt before the split', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([piecedLamp('a', 0, 0).prop]);
    layer.update(new THREE.Vector3());
    const whole = world.bodies().find((body) => body.id === 'prop:a')!;
    world.dislodge(whole);
    // A new street layer lands in the same frame, ahead of the sync.
    const fresh = piecedLamp('a', 0, 0);
    layer.setProps([fresh.prop]);
    layer.update(new THREE.Vector3());
    layer.sync();
    const ids = world.bodies().map((body) => body.id);
    expect(ids).not.toContain('prop:a');
    expect(ids.filter((id) => id === 'prop:a#column')).toHaveLength(1);
  });

  it('draws a piece that has come to rest moving again when it is struck again', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    const { prop, column } = piecedLamp('a', 0, 0);
    layer.setProps([prop]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    for (const body of world.bodies()) if (body.id === 'car') world.removeBody(body);
    for (let step = 0; step < 600; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }
    const lying = world.bodies().find((body) => body.id === 'prop:a#column')!;
    expect(lying.sleeping).toBe(true);
    const drawnAt = () => {
      const matrix = new THREE.Matrix4();
      column.getMatrixAt(0, matrix);
      return new THREE.Vector3().setFromMatrixPosition(matrix);
    };
    const before = drawnAt();
    // A low, heavy body driven through where it lies.
    const sweeper = createBody({
      id: 'sweeper', mass: 3000, neverSleep: true, friction: 0,
      colliders: [collider(box(3, 0.4, 0.5), new THREE.Vector3(0, 0.4, 0))],
      position: new THREE.Vector3(lying.position.x, 0, lying.position.z - 3),
    });
    sweeper.linearVelocity.set(0, 0, 8);
    world.addBody(sweeper);
    for (let step = 0; step < 60; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }
    expect(lying.position.distanceTo(before)).toBeGreaterThan(0.5);
    expect(drawnAt().distanceTo(before)).toBeGreaterThan(0.5);
  });

  it('breaks the same way when torn loose by a weapon', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([piecedLamp('a', 0, 0).prop]);
    layer.update(new THREE.Vector3());
    const whole = world.bodies().find((body) => body.id === 'prop:a')!;
    expect(world.dislodge(whole)).toBe(true);
    layer.sync();
    const ids = world.bodies().map((body) => body.id);
    expect(ids).toEqual(expect.arrayContaining(['prop:a#column', 'prop:a#head']));
    expect(ids).not.toContain('prop:a');
  });
});

describe('a prop knocked over', () => {
  const scaleOf = (mesh: THREE.InstancedMesh): number => {
    const matrix = new THREE.Matrix4();
    mesh.getMatrixAt(0, matrix);
    return matrix.getMaxScaleOnAxis();
  };

  it.each(['whole', 'in pieces'])('is taken away %s after ten seconds, and stays away in a rebuilt world', (how) => {
    const make = () => (how === 'whole' ? lampProp('a', 0, 0) : piecedLamp('a', 0, 0).prop);
    const removed: string[] = [];
    const world = createPhysicsWorld();
    const layer = createPropLayer(world, { onRemove: (prop) => removed.push(prop.id) });
    const prop = make();
    const standing = lampProp('b', 30, 0);
    layer.setProps([prop, standing]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    const bodies = () => world.bodies().filter((body) => body.id.startsWith('prop:a'));
    layer.sync(9.5);
    expect(bodies().length).toBeGreaterThan(0);
    expect(prop.parts.map(({ mesh }) => scaleOf(mesh)).every((scale) => Math.abs(scale - 1) < 1e-4)).toBe(true);
    // On its way: the base a lamp leaves standing goes with the rest.
    layer.sync(9.8);
    for (const { mesh } of prop.parts) expect(scaleOf(mesh)).toBeCloseTo(0.5, 4);
    layer.sync(10);
    expect(bodies()).toHaveLength(0);
    for (const { mesh } of prop.parts) expect(scaleOf(mesh)).toBe(0);
    expect(removed).toEqual(['a']);
    expect(scaleOf(standing.parts[0].mesh)).toBeCloseTo(1);
    expect(layer.dislodgedCount()).toBe(1);

    const fresh = make();
    layer.setProps([fresh, lampProp('b', 30, 0)]);
    for (const { mesh } of fresh.parts) expect(scaleOf(mesh)).toBe(0);
    layer.update(new THREE.Vector3());
    expect(bodies()).toHaveLength(0);
  });

  it('wakes what lay on it as it goes', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([lampProp('a', 0, 0)]);
    layer.update(new THREE.Vector3());
    crash(world, layer);
    const lamp = world.bodies().find((body) => body.id === 'prop:a')!;
    const crate = createBody({ id: 'crate', mass: 20, colliders: [collider(box(0.2, 0.2, 0.2))], position: lamp.position.clone().setY(0.5) });
    crate.sleeping = true;
    world.addBody(crate);
    layer.sync(10);
    expect(crate.sleeping).toBe(false);
  });
});

describe('createPropLayer', () => {
  it('only gives bodies to props near the focus point', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world, { activeRadius: 50, maxBodies: 100 });
    layer.setProps([lampProp('near', 10, 0), lampProp('far', 400, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    const ids = world.bodies().map((body) => body.id);
    expect(ids).toContain('prop:near');
    expect(ids).not.toContain('prop:far');
  });

  it('caps how many bodies exist, keeping the nearest', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world, { activeRadius: 500, maxBodies: 2 });
    layer.setProps([
      lampProp('c', 30, 0), lampProp('a', 5, 0), lampProp('d', 90, 0), lampProp('b', 12, 0),
    ]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(world.bodies().map((body) => body.id).sort()).toEqual(['prop:a', 'prop:b']);
  });

  it('holds up to 1600 bodies by default, enough for a bridge\'s railings beside the street', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps(Array.from({ length: 1700 }, (_, index) => lampProp(`p${index}`, (index % 50) * 3, Math.floor(index / 50) * 3)));
    layer.update(new THREE.Vector3(75, 0, 50));
    expect(world.bodies()).toHaveLength(1600);
  });

  it('does not rebuild the set until the focus has actually moved', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world, { activeRadius: 50, refreshDistance: 40 });
    layer.setProps([lampProp('near', 0, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    const first = world.bodies()[0];
    layer.update(new THREE.Vector3(3, 0, 0));
    expect(world.bodies()[0]).toBe(first);
    layer.update(new THREE.Vector3(100, 0, 0));
    expect(world.bodies()).toHaveLength(0);
  });

  it('stands a lamp on a hitbox wider than its column, weighing what the column does', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    const prop = lampProp('a', 0, 0);
    layer.setProps([prop]);
    layer.update(new THREE.Vector3(0, 0, 0));
    const body = world.bodies()[0];
    const shape = body.colliders[0].shape;
    expect(shape.kind === 'box' && shape.halfExtents.x).toBeCloseTo(0.3);
    expect(body.userData.mass).toBe(propProfile('street-light', prop.colliders).mass);
    expect(body.userData.looseColliders).toBe(prop.colliders);
  });

  it('starts every prop static, so an untouched street costs nothing to simulate', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([lampProp('a', 0, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(world.bodies()[0].type).toBe('static');
  });

  it('lays the post down in its instanced mesh once it has been knocked over', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    const prop = lampProp('a', 0, 0);
    layer.setProps([prop]);
    layer.update(new THREE.Vector3(0, 0, 0));
    world.addBody(striker(-2.2, 14));

    const dt = 1 / 60;
    for (let step = 0; step < 150; step += 1) {
      world.step(dt);
      layer.sync();
    }
    expect(layer.dislodgedCount()).toBe(1);
    // The rendered part was 2.3m up the standing post; on the ground it is barely up at all.
    expect(partPosition(prop).y).toBeLessThan(1.6);
  });

  it('draws a felled post moving again when something wakes it after it has settled', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    const prop = lampProp('a', 0, 0);
    layer.setProps([prop]);
    layer.update(new THREE.Vector3(0, 0, 0));
    world.addBody(striker(-2.2, 14));
    for (let step = 0; step < 750; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }
    const post = world.bodies().find((body) => body.id === 'prop:a')!;
    expect(post.sleeping).toBe(true);
    const before = partPosition(prop);
    // As a car driving into it does: the solver wakes it and sets it moving.
    wakeBody(post);
    post.linearVelocity.set(0, 2, 6);
    for (let step = 0; step < 20; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }
    expect(partPosition(prop).distanceTo(before)).toBeGreaterThan(0.5);
  });

  it('remembers a felled post across a world rebuild', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([lampProp('a', 0, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    world.addBody(striker(-2.2, 14));
    for (let step = 0; step < 150; step += 1) {
      world.step(1 / 60);
      layer.sync();
    }

    // A new snapshot: fresh props, fresh meshes, everything standing up again.
    const rebuilt = lampProp('a', 0, 0);
    layer.setProps([rebuilt]);
    layer.update(new THREE.Vector3(0, 0, 0));
    const body = world.bodies().find((candidate) => candidate.id === 'prop:a');
    expect(body?.type).toBe('dynamic');
    expect(partPosition(rebuilt).y).toBeLessThan(1.6);
  });

  it('drops every body it owns when disposed', () => {
    const world = createPhysicsWorld();
    const layer = createPropLayer(world);
    layer.setProps([lampProp('a', 0, 0), lampProp('b', 4, 0)]);
    layer.update(new THREE.Vector3(0, 0, 0));
    expect(world.bodies().length).toBe(2);
    layer.dispose();
    expect(world.bodies()).toHaveLength(0);
  });
});

it('a fountain stops an ordinary car impact without becoming dynamic', () => {
  const world = createPhysicsWorld();
  const layer = createPropLayer(world);
  const fountain = { ...lampProp('fountain', 0, 0), kind: 'fountain' as const, colliders: smallFurnitureColliders(1.25, 0.58) };
  layer.setProps([fountain]);
  layer.update(new THREE.Vector3());
  const car = striker(-3.4, 8);
  world.addBody(car);
  for (let step = 0; step < 90; step += 1) world.step(1 / 60);
  expect(world.bodies().find((body) => body.id === 'prop:fountain')?.type).toBe('static');
  expect(layer.dislodgedCount()).toBe(0);
  expect(car.position.z).toBeLessThan(0);
});

it('notifies onBreak with prop id and kind when a lamp is knocked over', () => {
  const world = createPhysicsWorld();
  const broken: Array<[string, string]> = [];
  const layer = createPropLayer(world, { onBreak: (id, kind) => broken.push([id, kind]) });
  layer.setProps([piecedLamp('street-light:0.00:0.00', 0, 0).prop]);
  layer.update(new THREE.Vector3());
  crash(world, layer);
  expect(broken).toEqual([['street-light:0.00:0.00', 'street-light']]);
});
