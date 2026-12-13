import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { groupIntoCells, hashMix, planCellSwap, PROP_CELL_METERS } from '@/world/props/propCells';
import { createPropCellLayer } from '@/world/props/propCellLayer';
import type { WorldProp } from '@/world/props/propRegistry';

interface Item { x: number; z: number; v: number }
const sign = (hash: number, item: Item) => hashMix(hashMix(hashMix(hash, item.x), item.z), item.v);

describe('groupIntoCells', () => {
  it('puts each placement in the cell it stands in, keeping their order', () => {
    const items: Item[] = [
      { x: 1, z: 1, v: 0 },
      { x: PROP_CELL_METERS + 1, z: 1, v: 0 },
      { x: 2, z: 2, v: 0 },
      { x: -1, z: -1, v: 0 },
    ];
    const cells = groupIntoCells(items, sign);
    expect(cells.size).toBe(3);
    const origin = [...cells.values()].find((cell) => cell.cx === 0 && cell.cz === 0)!;
    expect(origin.items).toEqual([items[0], items[2]]);
    expect([...cells.values()].some((cell) => cell.cx === -1 && cell.cz === -1)).toBe(true);
  });

  it('signs equal contents equally, and any change differently', () => {
    const items: Item[] = [{ x: 1, z: 1, v: 0 }, { x: 5, z: 5, v: 0 }];
    const a = [...groupIntoCells(items, sign).values()][0];
    const b = [...groupIntoCells(items.map((item) => ({ ...item })), sign).values()][0];
    expect(b.signature).toBe(a.signature);
    const moved = [...groupIntoCells([items[0], { x: 5, z: 5.01, v: 0 }], sign).values()][0];
    expect(moved.signature).not.toBe(a.signature);
    const fewer = [...groupIntoCells([items[0]], sign).values()][0];
    expect(fewer.signature).not.toBe(a.signature);
    const salted = [...groupIntoCells(items, sign, 1).values()][0];
    expect(salted.signature).not.toBe(a.signature);
  });
});

describe('planCellSwap', () => {
  it('keeps unchanged cells, builds new and changed ones nearest first, drops the emptied', () => {
    const cell = PROP_CELL_METERS;
    const before = groupIntoCells<Item>([
      { x: 10, z: 10, v: 0 },
      { x: cell * 1.5, z: 10, v: 0 },
      { x: cell * 4.5, z: 10, v: 0 },
    ], sign);
    const live = new Map([...before].map(([key, entry]) => [key, { signature: entry.signature }]));
    const next = groupIntoCells<Item>([
      { x: 10, z: 10, v: 0 },
      { x: cell * 1.5, z: 10, v: 1 },
      { x: cell * 7.5, z: 10, v: 0 },
      { x: cell * 3.5, z: 10, v: 0 },
    ], sign);
    const plan = planCellSwap(live, next, 0, 0);
    expect(plan.keep).toHaveLength(1);
    expect(plan.build.map((entry) => entry.items[0].x)).toEqual([cell * 1.5, cell * 3.5, cell * 7.5]);
    expect(plan.drop).toHaveLength(1);
  });
});

describe('createPropCellLayer', () => {
  const setup = () => {
    const parent = new THREE.Group();
    const built: number[] = [];
    const disposed: THREE.Object3D[] = [];
    const layer = createPropCellLayer<Item, { group: THREE.Group }>({
      parent,
      build: (items) => {
        built.push(items[0].x);
        const group = new THREE.Group();
        group.userData.items = items;
        return { group };
      },
      propsOf: (_batch, items, x) => items.map((item) => ({ id: `${item.x}`, anchorX: x }) as unknown as WorldProp),
      idsOf: (items) => items.map((item) => `${item.x}`),
      dispose: (batch) => disposed.push(batch.group),
    });
    return { parent, built, disposed, layer };
  };

  it('builds cells a pump at a time, nearest first, and keeps the unchanged ones on a retarget', () => {
    const { parent, built, disposed, layer } = setup();
    const first = groupIntoCells<Item>([{ x: 10, z: 10, v: 0 }, { x: 300, z: 10, v: 0 }], sign);
    layer.retarget(first, 300, 0);
    expect(layer.pending()).toBe(2);
    expect(layer.pump(-Infinity, true)).toBe(1);
    expect(built).toEqual([300]);
    layer.flush();
    expect(parent.children).toHaveLength(2);
    expect(layer.props()).toHaveLength(2);

    const second = groupIntoCells<Item>([{ x: 300, z: 10, v: 0 }, { x: 600, z: 10, v: 0 }], sign);
    layer.retarget(second, 600, 0);
    // The cell at 10 had nothing left: gone at once. The one at 300 is kept as it was.
    expect(disposed).toHaveLength(1);
    expect(layer.lastRetarget()).toEqual({ kept: 1, queued: 1, dropped: 1 });
    // A kept cell's frames are collected again round the new anchor.
    expect((layer.props()[0] as unknown as { anchorX: number }).anchorX).toBe(600);
    layer.flush();
    expect(built).toEqual([300, 10, 600]);
    expect(layer.find('600')?.index).toBe(0);
    expect(layer.find('10')).toBeNull();
  });

  it('leaves a changed cell up until its replacement is built', () => {
    const { parent, disposed, layer } = setup();
    layer.retarget(groupIntoCells<Item>([{ x: 10, z: 10, v: 0 }], sign), 0, 0);
    layer.flush();
    const old = parent.children[0];
    layer.retarget(groupIntoCells<Item>([{ x: 10, z: 10, v: 1 }], sign), 0, 0);
    expect(parent.children).toEqual([old]);
    expect(disposed).toHaveLength(0);
    const version = layer.version();
    layer.flush();
    expect(parent.children).toHaveLength(1);
    expect(parent.children[0]).not.toBe(old);
    expect(disposed).toEqual([old]);
    expect(layer.version()).toBeGreaterThan(version);
  });

  it('clears everything it holds', () => {
    const { parent, layer } = setup();
    layer.retarget(groupIntoCells<Item>([{ x: 10, z: 10, v: 0 }, { x: 300, z: 0, v: 0 }], sign), 0, 0);
    layer.pump(-Infinity, true);
    layer.clear();
    expect(parent.children).toHaveLength(0);
    expect(layer.pending()).toBe(0);
    expect(layer.props()).toHaveLength(0);
  });
});
