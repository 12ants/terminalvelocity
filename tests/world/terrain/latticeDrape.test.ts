import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { constrainInnerSeam, ElevationSampler, type WorldElevation } from '@/world/terrain/elevation';
import { drapeOnLattice } from '@/world/terrain/latticeDrape';

function hillySampler(): ElevationSampler {
  const columns = 20;
  const rows = 20;
  const heights = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      heights[row * columns + column] = Math.sin(column * 0.7) * 3 + Math.cos(row * 0.9) * 2 + column * 0.4;
    }
  }
  const elevation: WorldElevation = { minX: -40, minZ: -40, cellSize: 8, columns, rows, heights };
  return new ElevationSampler(elevation, 1);
}

function quad(x0: number, z0: number, x1: number, z1: number, y: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    x0, y, z0, x1, y, z0, x1, y, z1,
    x0, y, z0, x1, y, z1, x0, y, z1,
  ], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(Array.from({ length: 6 }, () => [0, 1, 0]).flat(), 3));
  return geometry;
}

/** Triangle soup, whichever form the geometry is in. */
const soup = (geometry: THREE.BufferGeometry) => (geometry.index ? geometry.toNonIndexed() : geometry);

function planArea(geometry: THREE.BufferGeometry): number {
  const p = soup(geometry).getAttribute('position');
  let area = 0;
  for (let i = 0; i < p.count; i += 3) {
    area += Math.abs((p.getX(i + 1) - p.getX(i)) * (p.getZ(i + 2) - p.getZ(i)) - (p.getX(i + 2) - p.getX(i)) * (p.getZ(i + 1) - p.getZ(i))) / 2;
  }
  return area;
}

/** Worst gap, over points spread inside every output triangle, between the triangle's own
 * plane and the ground plus `relief`. */
function worstGap(geometry: THREE.BufferGeometry, sampler: ElevationSampler, relief: number): number {
  const p = soup(geometry).getAttribute('position');
  let worst = 0;
  for (let i = 0; i < p.count; i += 3) {
    for (const [a, b] of [[1 / 3, 1 / 3], [0.1, 0.8], [0.7, 0.2], [0.45, 0.1]]) {
      const c = 1 - a - b;
      const x = p.getX(i) * a + p.getX(i + 1) * b + p.getX(i + 2) * c;
      const y = p.getY(i) * a + p.getY(i + 1) * b + p.getY(i + 2) * c;
      const z = p.getZ(i) * a + p.getZ(i + 1) * b + p.getZ(i + 2) * c;
      worst = Math.max(worst, Math.abs(y - (sampler.heightAt(x, z) + relief)));
    }
  }
  return worst;
}

describe('drapeOnLattice', () => {
  const sampler = hillySampler();

  it('lays a flat sheet on the ground exactly, between its vertices as well as at them', () => {
    const source = quad(-13.3, -7.1, 41.9, 29.4, 0.05);
    const draped = drapeOnLattice(source, sampler, { absolute: false });
    expect(worstGap(draped, sampler, 0.05)).toBeLessThan(1e-4);
    expect(planArea(draped)).toBeCloseTo(planArea(source), 3);
    // A vertex per vertex lifted would miss the hill by metres across a 55m quad.
    expect(worstGap(source, sampler, 0.05)).toBeGreaterThan(0.5);
  });

  it('takes the ground off absolute heights before the cut, and puts it back exactly', () => {
    const source = quad(3, 5, 27, 21, 0);
    const p = source.getAttribute('position');
    for (let i = 0; i < p.count; i += 1) p.setY(i, sampler.heightAt(p.getX(i), p.getZ(i)) + 0.1);
    const draped = drapeOnLattice(source, sampler, { absolute: true });
    expect(worstGap(draped, sampler, 0.1)).toBeLessThan(1e-4);
  });

  it('carries the other attributes through and leans the normals with the slope', () => {
    const draped = drapeOnLattice(quad(0, 0, 16, 16, 0), sampler, { absolute: false });
    const uv = draped.getAttribute('uv');
    const normal = draped.getAttribute('normal');
    const position = draped.getAttribute('position');
    for (let i = 0; i < uv.count; i += 1) {
      expect(uv.getX(i)).toBeCloseTo(position.getX(i) / 16, 4);
      const slope = sampler.gradientAt(position.getX(i), position.getZ(i), { x: 0, z: 0 });
      const n = new THREE.Vector3(-slope.x, 1, -slope.z).normalize();
      expect(normal.getX(i)).toBeCloseTo(n.x, 4);
      expect(normal.getY(i)).toBeCloseTo(n.y, 4);
    }
  });

  it('splits a vertical face where its foot crosses a crease, keeping the foot on the ground', () => {
    const geometry = new THREE.BufferGeometry();
    // A 30m kerb face, 12cm tall, running diagonally across several cells.
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([
      -10, 0, -9, 20, 0, 14, 20, 0.12, 14,
      -10, 0, -9, 20, 0.12, 14, -10, 0.12, -9,
    ], 3));
    const draped = soup(drapeOnLattice(geometry, sampler, { absolute: false }));
    const p = draped.getAttribute('position');
    expect(p.count).toBeGreaterThan(6);
    const relief = (i: number) => p.getY(i) - sampler.heightAt(p.getX(i), p.getZ(i));
    // Along every stretch of the foot, the face's own edge and the ground agree midway too.
    let feet = 0;
    let worst = 0;
    for (let i = 0; i < p.count; i += 3) {
      for (const [a, b] of [[i, i + 1], [i + 1, i + 2], [i + 2, i]]) {
        if (Math.abs(relief(a)) > 1e-4 || Math.abs(relief(b)) > 1e-4) continue;
        if (Math.hypot(p.getX(a) - p.getX(b), p.getZ(a) - p.getZ(b)) < 1e-3) continue;
        feet += 1;
        const y = (p.getY(a) + p.getY(b)) / 2;
        worst = Math.max(worst, Math.abs(y - sampler.heightAt((p.getX(a) + p.getX(b)) / 2, (p.getZ(a) + p.getZ(b)) / 2)));
      }
    }
    expect(feet).toBeGreaterThan(3);
    expect(worst).toBeLessThan(1e-4);
    for (let i = 0; i < p.count; i += 1) {
      expect(relief(i)).toBeGreaterThan(-1e-4);
      expect(relief(i)).toBeLessThan(0.12 + 1e-4);
    }
  });

  it('only lifts what lies off the grid', () => {
    const source = quad(500, 500, 540, 520, 0.2);
    const draped = soup(drapeOnLattice(source, sampler, { absolute: false }));
    expect(draped.getAttribute('position').count).toBe(6);
  });

  it('drapes flat sheets and vertical kerbs across a nested inner/outer seam with zero gap', () => {
    const outerCols = 16;
    const outerRows = 16;
    const outerHeights = new Float32Array(outerCols * outerRows);
    for (let r = 0; r < outerRows; r += 1) {
      for (let c = 0; c < outerCols; c += 1) {
        outerHeights[r * outerCols + c] = Math.sin(c * 0.6) * 2.5 + Math.cos(r * 0.8) * 1.8;
      }
    }
    const outer: WorldElevation = { minX: -64, minZ: -64, cellSize: 8, columns: outerCols, rows: outerRows, heights: outerHeights };
    // Inner 4m grid spanning [-16, 16] x [-16, 16] (aligned to 8m outer cells) with sharp local hill.
    const innerCols = 9;
    const innerRows = 9;
    const innerHeights = new Float32Array(innerCols * innerRows);
    for (let r = 0; r < innerRows; r += 1) {
      for (let c = 0; c < innerCols; c += 1) {
        const x = -16 + c * 4;
        const z = -16 + r * 4;
        innerHeights[r * innerCols + c] = Math.sin(x * 0.25) * 2.2 + Math.cos(z * 0.3) * 1.9 + 1.5;
      }
    }
    const inner = { minX: -16, minZ: -16, cellSize: 4, columns: innerCols, rows: innerRows, heights: innerHeights };
    constrainInnerSeam(outer, inner);
    const nested = new ElevationSampler({ ...outer, inner }, 1);

    const sheet = quad(-30.5, -26.3, 28.7, 29.1, 0.05);
    const draped = drapeOnLattice(sheet, nested, { absolute: false });
    expect(worstGap(draped, nested, 0.05)).toBeLessThan(1e-4);
    expect(planArea(draped)).toBeCloseTo(planArea(sheet), 3);

    // Vertical kerb crossing out of outer, across the seam, through inner, and back out.
    const kerb = new THREE.BufferGeometry();
    kerb.setAttribute('position', new THREE.Float32BufferAttribute([
      -26, 0, -22, 24, 0, 20, 24, 0.14, 20,
      -26, 0, -22, 24, 0.14, 20, -26, 0.14, -22,
    ], 3));
    const drapedKerb = soup(drapeOnLattice(kerb, nested, { absolute: false }));
    const p = drapedKerb.getAttribute('position');
    const relief = (i: number) => p.getY(i) - nested.heightAt(p.getX(i), p.getZ(i));
    let worstFoot = 0;
    for (let i = 0; i < p.count; i += 3) {
      for (const [a, b] of [[i, i + 1], [i + 1, i + 2], [i + 2, i]]) {
        if (Math.abs(relief(a)) > 1e-4 || Math.abs(relief(b)) > 1e-4) continue;
        if (Math.hypot(p.getX(a) - p.getX(b), p.getZ(a) - p.getZ(b)) < 1e-3) continue;
        const midY = (p.getY(a) + p.getY(b)) / 2;
        worstFoot = Math.max(worstFoot, Math.abs(midY - nested.heightAt((p.getX(a) + p.getX(b)) / 2, (p.getZ(a) + p.getZ(b)) / 2)));
      }
    }
    expect(worstFoot).toBeLessThan(1e-4);
  });
});
