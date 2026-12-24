import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createGroundCuts, planeToWorld, subtractCuts, subtractCutsFromArea, trianglesOver, type GroundCuts } from '@/world/terrain/groundCuts';
import { ringsToPaths } from '@/world/roads/polygonOps';
import { pointInRing } from '@/world/geo';
import type { WorldArea } from '@/world/types';

const square = [{ x: -5, z: -5 }, { x: 5, z: -5 }, { x: 5, z: 5 }, { x: -5, z: 5 }];
const cuts = (): GroundCuts => createGroundCuts(ringsToPaths([square]))!;

/** A `size` m grid in XZ at y = 0, centred on (cx, cz), with `size / cell` cells a side. */
function xzGrid(size: number, cell: number, cx = 0, cz = 0): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(size, size, size / cell, size / cell);
  geometry.rotateX(-Math.PI / 2);
  geometry.translate(cx, 0, cz);
  return geometry;
}

/** Each triangle's three corners, read through the index if there is one. */
function triangles(geometry: THREE.BufferGeometry): THREE.Vector3[][] {
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const result: THREE.Vector3[][] = [];
  for (let at = 0; at < count; at += 3) {
    const corners = [0, 1, 2].map((offset) => {
      const vertex = index ? index.getX(at + offset) : at + offset;
      return new THREE.Vector3(position.getX(vertex), position.getY(vertex), position.getZ(vertex));
    });
    result.push(corners);
  }
  return result;
}

const xzArea = ([a, b, c]: THREE.Vector3[]) => Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
const insideSquare = (x: number, z: number) => Math.abs(x) < 5 - 1e-6 && Math.abs(z) < 5 - 1e-6;

describe('createGroundCuts', () => {
  it('returns no cuts for no paths', () => {
    expect(createGroundCuts([])).toBeNull();
  });

  it('answers contains inside and outside, and far outside its extent', () => {
    const cut = cuts();
    expect(cut.contains(0, 0)).toBe(true);
    expect(cut.contains(20, 0)).toBe(false);
    expect(cut.contains(-10000, 0)).toBe(false);
    expect(cut.contains(0, 10000)).toBe(false);
  });
});

describe('subtractCuts', () => {
  it('leaves geometry the cuts do not reach untouched', () => {
    const far = xzGrid(40, 4, 500, 500);
    expect(subtractCuts(far, cuts())).toBe(far);
  });

  it('cuts a hole in a flat XZ grid', () => {
    const result = subtractCuts(xzGrid(40, 4), cuts());
    const faces = triangles(result);
    const area = faces.reduce((sum, face) => sum + xzArea(face), 0);
    expect(area).toBeCloseTo(1600 - 100, 2);
    for (const face of faces) {
      const cx = (face[0].x + face[1].x + face[2].x) / 3;
      const cz = (face[0].z + face[1].z + face[2].z) / 3;
      expect(insideSquare(cx, cz)).toBe(false);
    }
  });

  it('interpolates heights and colours on the new edges', () => {
    // 3 m cells, so the cut's edges at ±5 fall inside cells rather than on their edges.
    const geometry = xzGrid(42, 3);
    const position = geometry.getAttribute('position');
    const colors = new Float32Array(position.count * 3);
    for (let vertex = 0; vertex < position.count; vertex += 1) {
      position.setY(vertex, position.getX(vertex) * 0.1);
      const shade = (position.getX(vertex) + 21) / 42;
      colors.set([shade, 1 - shade, 0.5], vertex * 3);
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const result = subtractCuts(geometry, cuts());
    expect(result).not.toBe(geometry);
    const out = result.getAttribute('position');
    const color = result.getAttribute('color');
    for (let vertex = 0; vertex < out.count; vertex += 1) {
      expect(out.getY(vertex)).toBeCloseTo(out.getX(vertex) * 0.1, 5);
      // Linear in x across the grid, so the interpolated colour is exactly the formula's.
      expect(color.getX(vertex)).toBeCloseTo((out.getX(vertex) + 21) / 42, 5);
      expect(color.getZ(vertex)).toBeCloseTo(0.5, 5);
    }
  });

  it('cuts a plane in its own frame', () => {
    // As the flat world lays its ground: an XY plane turned -90 degrees about x, at the anchor.
    const plane = new THREE.PlaneGeometry(40, 40, 10, 10);
    const result = subtractCuts(plane, createGroundCuts(ringsToPaths([square.map((p) => ({ x: p.x + 100, z: p.z + 200 }))]))!, planeToWorld(100, 200));
    const faces = triangles(result);
    const area = faces.reduce((sum, [a, b, c]) => sum + Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2, 0);
    expect(area).toBeCloseTo(1600 - 100, 2);
    for (const face of faces) {
      const cx = (face[0].x + face[1].x + face[2].x) / 3;
      const cy = (face[0].y + face[1].y + face[2].y) / 3;
      // Local (x, y) is world (anchorX + x, anchorZ - y).
      expect(insideSquare(cx, -cy)).toBe(false);
    }
  });

  it('keeps vertical faces outside the cut and drops those inside', () => {
    // A box from x = 0 to 20 crossing the cut's east edge at x = 5.
    const box = new THREE.BoxGeometry(20, 2, 4);
    box.translate(10, 1, 0);
    const result = subtractCuts(box, cuts());
    for (const face of triangles(result)) {
      const vertical = xzArea(face) < 1e-6;
      if (!vertical) continue;
      const cx = (face[0].x + face[1].x + face[2].x) / 3;
      const cz = (face[0].z + face[1].z + face[2].z) / 3;
      expect(insideSquare(cx, cz)).toBe(false);
    }
    // The far end's wall, at x = 20, is still there.
    expect(triangles(result).some((face) => face.every((corner) => Math.abs(corner.x - 20) < 1e-6))).toBe(true);
  });
});

describe('subtractCutsFromArea', () => {
  it('splits an area the cut crosses into what is left', () => {
    const area: WorldArea = {
      id: 'park', kind: 'grass',
      rings: [[{ x: -20, z: -2 }, { x: 20, z: -2 }, { x: 20, z: 2 }, { x: -20, z: 2 }]],
    };
    const pieces = subtractCutsFromArea(area, cuts());
    expect(pieces).toHaveLength(2);
    expect(pieces.map((piece) => piece.id).sort()).toEqual(['park:cut0', 'park:cut1']);
    for (const piece of pieces) {
      expect(piece.kind).toBe('grass');
      for (const point of piece.rings[0]) expect(Math.abs(point.x)).toBeGreaterThanOrEqual(5 - 1e-6);
    }
  });

  it('opens a cut wholly inside an area into notches, for a ground layer that draws no holes', () => {
    const area: WorldArea = {
      id: 'park', kind: 'grass',
      rings: [[{ x: -40, z: -40 }, { x: 40, z: -40 }, { x: 40, z: 40 }, { x: -40, z: 40 }]],
    };
    // By default the cut is a hole in the one piece, as water (which draws holes) takes it.
    const holed = subtractCutsFromArea(area, cuts());
    expect(holed).toHaveLength(1);
    expect(holed[0].rings).toHaveLength(2);
    const pieces = subtractCutsFromArea(area, cuts(), { withoutHoles: true });
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    let covered = 0;
    for (const piece of pieces) {
      expect(piece.rings).toHaveLength(1);
      const ring = piece.rings[0];
      expect(pointInRing({ x: 0, z: 0 }, ring)).toBe(false);
      let twice = 0;
      for (let index = 0; index < ring.length; index += 1) {
        const a = ring[index];
        const b = ring[(index + 1) % ring.length];
        twice += a.x * b.z - b.x * a.z;
      }
      covered += Math.abs(twice) / 2;
    }
    // The whole area less the cut, none of it lost or doubled by the split.
    expect(covered).toBeCloseTo(80 * 80 - 10 * 10, 0);
  });

  it('hands back an area the cut misses as it is', () => {
    const area: WorldArea = { id: 'far', kind: 'grass', rings: [[{ x: 100, z: 100 }, { x: 110, z: 100 }, { x: 110, z: 110 }]] };
    expect(subtractCutsFromArea(area, cuts())).toEqual([area]);
  });
});

describe('the seams of a cut area', () => {
  it('stay seams, and the edges of the cut are shores', () => {
    const lake: WorldArea = {
      id: 'lake', kind: 'lake',
      rings: [[{ x: 0, z: -50 }, { x: 80, z: -50 }, { x: 80, z: 50 }, { x: 0, z: 50 }]],
      seams: [[false, true, false, true]],
    };
    const [left] = subtractCutsFromArea(lake, cuts());
    const ring = left.rings[0];
    const flags = left.seams![0]!;
    expect(flags).toHaveLength(ring.length);
    ring.forEach((point, index) => {
      const next = ring[(index + 1) % ring.length];
      const onBorder = (point.x === 0 && next.x === 0) || (point.x === 80 && next.x === 80);
      expect(flags[index]).toBe(onBorder);
    });
    // The west border either side of the cutting, and the east one.
    expect(flags.filter(Boolean)).toHaveLength(3);
  });
});

describe('trianglesOver', () => {
  it('keeps the triangles a cut may reach, whole, and nothing with no cuts', () => {
    const grid = xzGrid(80, 10);
    const kept = triangles(trianglesOver(grid, cuts()));
    expect(kept.length).toBeGreaterThan(0);
    expect(kept.length).toBeLessThan(triangles(grid).length / 4);
    // All of the square is still covered.
    const inside = kept.filter((triangle) => triangle.every((corner) => Math.abs(corner.x) <= 10 && Math.abs(corner.z) <= 10));
    expect(inside.reduce((sum, triangle) => sum + xzArea(triangle), 0)).toBeGreaterThanOrEqual(400 - 1e-6);
    expect(triangles(trianglesOver(grid, null))).toEqual([]);
  });
});
