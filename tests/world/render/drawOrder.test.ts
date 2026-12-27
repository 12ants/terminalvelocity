import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { compareOpaque, compareTransparent, forReversedDepth, type DrawItem } from '@/world/render/drawOrder';

describe('compareOpaque', () => {
  const [first, second, third] = [new THREE.Material(), new THREE.Material(), new THREE.Material()];
  const programs = new Map([[first, 7], [second, 2], [third, 7]]);
  const sorted = (items: Array<[string, THREE.Material, number, number?]>): string[] => items
    .map(([name, material, z, renderOrder = 0], id) => ({ name, item: { id, groupOrder: 0, renderOrder, material, z } satisfies DrawItem }))
    .sort((a, b) => compareOpaque(a.item, b.item, (material) => programs.get(material) ?? -1))
    .map(({ name }) => name);

  it('keeps materials that share a program together, and each material nearest first', () => {
    expect(sorted([['a far', first, 9], ['b', second, 1], ['c', third, 2], ['a near', first, 3]]))
      .toEqual(['b', 'a near', 'a far', 'c']);
  });

  it('never overrides the render order', () => {
    expect(sorted([['last', second, 1, 1_000], ['a', first, 9]])).toEqual(['a', 'last']);
  });
});

describe('forReversedDepth', () => {
  it('comes to the same order once three has turned the list round, the nearer having the larger z', () => {
    const material = new THREE.Material();
    const item = (id: number, renderOrder: number, distance: number): DrawItem => ({ id, groupOrder: 0, renderOrder, material, z: distance });
    // Roads, their paint, the sky; near and far; two at one distance.
    const items = [item(1, 5, 30), item(2, 2, 10), item(3, 2, 40), item(4, 1_000, 1), item(5, 2, 10), item(6, 5, 20)];
    for (const compare of [compareTransparent, (a: DrawItem, b: DrawItem) => compareOpaque(a, b, () => 1)]) {
      const plain = [...items].sort(compare).map(({ id }) => id);
      const turned = items.map((entry) => ({ ...entry, z: 1 / entry.z })).sort(forReversedDepth(compare)).reverse().map(({ id }) => id);
      expect(turned).toEqual(plain);
    }
  });
});
