import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { compareOpaque, type DrawItem } from '@/world/render/drawOrder';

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
