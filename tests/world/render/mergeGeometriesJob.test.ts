import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

import { mergeGeometriesAtOnce, mergeGeometriesJob } from '@/world/render/mergeGeometriesJob';

function run<T>(job: Generator<void, T, void>): { value: T; slices: number } {
  let slices = 0;
  let step = job.next();
  while (!step.done) {
    slices += 1;
    step = job.next();
  }
  return { value: step.value, slices };
}

/** Every attribute and the index, compared element for element and by array type. */
function expectSameGeometry(actual: THREE.BufferGeometry | null, expected: THREE.BufferGeometry | null) {
  expect(actual === null).toBe(expected === null);
  if (!actual || !expected) return;
  expect(Object.keys(actual.attributes).sort()).toEqual(Object.keys(expected.attributes).sort());
  for (const name of Object.keys(expected.attributes)) {
    const a = actual.attributes[name] as THREE.BufferAttribute;
    const b = expected.attributes[name] as THREE.BufferAttribute;
    expect(a.array.constructor).toBe(b.array.constructor);
    expect(a.itemSize).toBe(b.itemSize);
    expect(a.normalized).toBe(b.normalized);
    expect(Array.from(a.array)).toEqual(Array.from(b.array));
  }
  expect(actual.index === null).toBe(expected.index === null);
  if (actual.index && expected.index) {
    expect(actual.index.array.constructor).toBe(expected.index.array.constructor);
    expect(Array.from(actual.index.array)).toEqual(Array.from(expected.index.array));
  }
}

const mixed = () => [
  new THREE.BoxGeometry(1, 2, 3),
  new THREE.PlaneGeometry(4, 5, 3, 2),
  new THREE.CylinderGeometry(1, 1, 2, 9),
];

describe('mergeGeometriesJob', () => {
  it('merges indexed geometries exactly as mergeGeometries does', () => {
    expectSameGeometry(mergeGeometriesAtOnce(mixed()), mergeGeometries(mixed(), false));
  });

  it('merges geometries without an index, too', () => {
    const plain = () => mixed().map((geometry) => geometry.toNonIndexed());
    expectSameGeometry(mergeGeometriesAtOnce(plain()), mergeGeometries(plain(), false));
  });

  it('takes a 32-bit index exactly where three would', () => {
    // A plane of (n+1)^2 vertices: 65 535 of them reaches the value three keeps free.
    for (const segments of [254, 255, 256]) {
      const planes = () => [new THREE.PlaneGeometry(1, 1, segments, segments)];
      expectSameGeometry(mergeGeometriesAtOnce(planes()), mergeGeometries(planes(), false));
    }
  }, 20_000);

  it('yields as it copies, and gives the same geometry whatever the slice size', () => {
    const many = () => Array.from({ length: 40 }, (_, index) => new THREE.SphereGeometry(1 + index * 0.01, 16, 12));
    const { value, slices } = run(mergeGeometriesJob(many(), 1_000));
    expect(slices).toBeGreaterThan(5);
    expectSameGeometry(value, mergeGeometries(many(), false));
  });

  it('hands mismatched geometries to mergeGeometries whole', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const withColor = new THREE.BoxGeometry();
      withColor.setAttribute('color', new THREE.BufferAttribute(new Float32Array(withColor.attributes.position.count * 3), 3));
      // Different attribute sets: mergeGeometries refuses them, and so does the job.
      expect(mergeGeometriesAtOnce([new THREE.BoxGeometry(), withColor])).toBeNull();
      // Indexed beside unindexed, likewise.
      expect(mergeGeometriesAtOnce([new THREE.BoxGeometry(), new THREE.BoxGeometry().toNonIndexed()])).toBeNull();
    } finally {
      error.mockRestore();
    }
  });

  it('is nothing for nothing', () => {
    expect(mergeGeometriesAtOnce([])).toBeNull();
  });
});
