import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { coarsen, loadSimplify, type CoarseDetail } from '@/world/render/coarseRuns';

const METRES = 40;

/** A street 6 m wide of a quad a metre, no vertex shared between two, as pieces are laid one
 * after another. `heightAt` its ground, `kindAt` what a quad of it is. */
function street(heightAt: (x: number) => number = () => 0, kindAt: (x: number) => number = () => 0): THREE.BufferGeometry {
  const at: number[] = [];
  const kinds: number[] = [];
  for (let x = 0; x < METRES; x += 1) {
    for (const [dx, z] of [[0, 0], [0, 6], [1, 0], [1, 0], [0, 6], [1, 6]]) {
      at.push(x + dx, heightAt(x + dx), z);
      kinds.push(kindAt(x));
    }
  }
  return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute(at, 3))
    .setAttribute('kind', new THREE.Float32BufferAttribute(kinds, 1));
}

async function coarse(geometry: THREE.BufferGeometry, detail: CoarseDetail): Promise<THREE.Vector3[]> {
  const simplify = await loadSimplify();
  const total = geometry.attributes.position.count;
  const out = new Uint16Array(total);
  const count = coarsen(geometry, Array.from({ length: total }, (_value, corner) => corner), 0, total, detail, simplify!, out, 0);
  return Array.from(out.subarray(0, count), (vertex) => new THREE.Vector3().fromBufferAttribute(geometry.attributes.position as THREE.BufferAttribute, vertex));
}

const areaOf = (corners: THREE.Vector3[]): number => {
  let area = 0;
  for (let at = 0; at < corners.length; at += 3) area += new THREE.Triangle(corners[at], corners[at + 1], corners[at + 2]).getArea();
  return area;
};

describe('the far version of a street', () => {
  it('is a straight one in two triangles, though each piece of it had vertices of its own', async () => {
    const corners = await coarse(street(), { size: 0.15 });
    expect(corners).toHaveLength(6);
    expect(areaOf(corners)).toBeCloseTo(METRES * 6);
  });

  it('keeps to a hill it goes over, closer than to its kerbs', async () => {
    const corners = await coarse(street((x) => Math.min(x, METRES - x) * 0.1), { size: 0.15 });
    expect(corners.length).toBeLessThan(METRES * 6 / 2);
    expect(Math.max(...corners.map(({ y }) => y))).toBeCloseTo(METRES * 0.05, 1);
  });

  it('keeps two kinds of paving apart where they meet', async () => {
    const corners = await coarse(street(undefined, (x) => (x < 10 ? 0 : 1)), { size: 0.15, keep: [['kind', 0], ['none', 0]] });
    expect(corners).toHaveLength(12);
    expect(corners.filter(({ x }) => x === 10).length).toBeGreaterThan(3);
  });
});
