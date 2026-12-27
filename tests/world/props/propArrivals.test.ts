import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ARRIVAL_SPEED, instanceArrivals, orderArrivals, shownAt } from '@/world/props/propArrivals';
import { createPropCellLayer } from '@/world/props/propCellLayer';
import { groupIntoCells, hashMix, PROP_CELL_METERS } from '@/world/props/propCells';
import type { WorldProp } from '@/world/props/propRegistry';

interface Item { x: number; z: number; v?: number }
const sign = (hash: number, item: Item) => hashMix(hashMix(hashMix(hash, item.x), item.z), item.v ?? 0);
const meshOf = (count: number) => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), count);
  for (let index = 0; index < count; index += 1) mesh.setMatrixAt(index, new THREE.Matrix4().makeTranslation(index * 50, 0, 0));
  return mesh;
};

describe('orderArrivals', () => {
  const player = { x: 0, z: 0 };

  it('brings items in nearest the player first, one front speed apart', () => {
    const { items, times } = orderArrivals<Item>([{ x: 200, z: 0 }, { x: 40, z: 0 }, { x: 0, z: 120 }], [], player, 10, { since: 10, from: 40 });
    expect(items.map((item) => item.x + item.z)).toEqual([40, 120, 200]);
    expect(times[0]).toBeCloseTo(10);
    expect(times[1]).toBeCloseTo(10 + 80 / ARRIVAL_SPEED);
    expect(times[2]).toBeCloseTo(10 + 160 / ARRIVAL_SPEED);
  });

  it('has what already stood there in from the start, wherever it stands', () => {
    const { items, times } = orderArrivals<Item>([{ x: 40, z: 0 }, { x: 200, z: 0 }], [{ x: 200, z: 0 }], player, 10, { since: 10, from: 0 });
    expect(items[0].x).toBe(200);
    expect(times[0]).toBe(-Infinity);
    expect(times[1]).toBeGreaterThanOrEqual(10);
  });

  it('starts a cell built after the front has passed it from when it is built, not all at once', () => {
    const { times } = orderArrivals<Item>([{ x: 40, z: 0 }, { x: 200, z: 0 }], [], player, 30, { since: 10, from: 0 });
    expect(times[0]).toBe(30);
    expect(times[1]).toBeCloseTo(31);
  });

  it('runs out at the pace it is given, from the first new item where nothing has set it off', () => {
    const front = { since: 10, from: null as number | null };
    const { times } = orderArrivals<Item>([{ x: 300, z: 0 }, { x: 600, z: 0 }], [], player, 10, front, (metres) => metres / 300);
    expect(front.from).toBe(300);
    expect(times).toEqual([10, 11]);
  });
});

describe('shownAt', () => {
  it('counts up each mesh as its own items come in, culled by all of them throughout', () => {
    const trunks = meshOf(3);
    const crowns = meshOf(2);
    const arrivals = instanceArrivals([{ mesh: trunks, itemOf: [0, 1, 2] }, { mesh: crowns, itemOf: [0, 2] }], [1, 2, 3]);
    expect([trunks.count, crowns.count]).toEqual([0, 0]);
    expect(trunks.boundingSphere!.radius).toBeGreaterThan(50);
    expect(shownAt(arrivals, 2)).toBe(2);
    expect([trunks.count, crowns.count]).toEqual([2, 1]);
    expect(shownAt(arrivals, Infinity)).toBe(3);
    expect([trunks.count, crowns.count]).toEqual([3, 2]);
  });
});

describe('a cell layer whose items arrive', () => {
  const setup = () => {
    const arrived: number[] = [];
    const layer = createPropCellLayer<Item, { group: THREE.Group; mesh: THREE.InstancedMesh }>({
      parent: new THREE.Group(),
      build: (items) => {
        const mesh = meshOf(items.length);
        return { group: new THREE.Group().add(mesh), mesh };
      },
      // As the prop registry reads them: an instance past the mesh's count has no frame.
      propsOf: (batch, items) => items.slice(0, batch.mesh.count).map((item) => ({ id: `${item.x}` }) as unknown as WorldProp),
      dispose: () => {},
      arriving: (batch, items) => [{ mesh: batch.mesh, itemOf: items.map((_, index) => index) }],
      onArrive: (item) => arrived.push(item.x),
    });
    return { layer, arrived };
  };
  const cells = (...items: Item[]) => groupIntoCells(items, sign);

  it('brings them in on the clock, across cells as within one, with every frame there from the first', () => {
    const { layer, arrived } = setup();
    layer.setTime(5);
    layer.retarget(cells({ x: 10, z: 0 }, { x: 170, z: 0 }, { x: PROP_CELL_METERS + 74, z: 0 }), 0, 0);
    while (layer.pending()) layer.pump(-Infinity, true);
    expect(layer.arriving()).toBe(true);
    expect(layer.props()).toHaveLength(3);
    // The nearest at once: the front sets off from it.
    expect(arrived).toEqual([10]);
    layer.setTime(5.9);
    expect(arrived).toEqual([10]);
    layer.setTime(6.1);
    expect(arrived).toEqual([10, 170]);
    layer.setTime(8);
    expect(arrived).toEqual([10, 170, PROP_CELL_METERS + 74]);
    expect(layer.arriving()).toBe(false);
  });

  it('keeps every frame of a cell still filling in when the layer moves on', () => {
    const { layer } = setup();
    const target = cells({ x: 10, z: 0 }, { x: 170, z: 0 });
    layer.retarget(target, 0, 0);
    layer.pump(-Infinity, true);
    layer.setTime(0.1);
    layer.retarget(target, 50, 0);
    expect(layer.props()).toHaveLength(2);
    expect([...layer.batches()][0].mesh.count).toBe(1);
  });

  it('leaves what stood in a changed cell standing, and brings in only what is new', () => {
    const { layer, arrived } = setup();
    layer.retarget(cells({ x: 10, z: 0 }, { x: 170, z: 0 }), 0, 0);
    layer.flush();
    expect(layer.arriving()).toBe(false);
    layer.retarget(cells({ x: 10, z: 0 }, { x: 90, z: 0 }, { x: 170, z: 0 }, { x: 250, z: 0 }), 0, 0);
    layer.pump(-Infinity, true);
    // The nearest new one does not wait for the front to cross the ground before it.
    expect([...layer.batches()][0].mesh.count).toBe(3);
    layer.setTime(0.9);
    expect([...layer.batches()][0].mesh.count).toBe(3);
    layer.setTime(2);
    expect([...layer.batches()][0].mesh.count).toBe(4);
    expect(arrived).toContain(250);
  });
});
