import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { splitGeometryByTilesJob, type SplitGeometryOptions } from '@/world/render/splitGeometryJob';

function splitWithOrder(geometry: THREE.BufferGeometry, options: SplitGeometryOptions) {
  const job = splitGeometryByTilesJob(geometry, options);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const split = (geometry: THREE.BufferGeometry, options: SplitGeometryOptions) => splitWithOrder(geometry, options).pieces;

/** Every triangle as a sorted string of its corners' positions and colours. */
function triangles(geometry: THREE.BufferGeometry): string[] {
  const position = geometry.getAttribute('position');
  const color = geometry.getAttribute('color');
  const index = geometry.index!;
  const out: string[] = [];
  for (let corner = 0; corner < index.count; corner += 3) {
    const corners = [0, 1, 2].map((offset) => {
      const vertex = index.getX(corner + offset);
      return [position.getX(vertex), position.getY(vertex), position.getZ(vertex), color.getX(vertex)].map((value) => value.toFixed(3)).join(',');
    });
    out.push(corners.join(' '));
  }
  return out;
}

/** A 1km square sheet on the ground, 8m cells, with a colour per vertex. */
function sheet(size = 1_000, segments = 125): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(size, size, segments, segments).rotateX(-Math.PI / 2);
  const position = geometry.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let vertex = 0; vertex < position.count; vertex += 1) colors[vertex * 3] = (position.getX(vertex) + size / 2) / size;
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

describe('splitGeometryByTilesJob', () => {
  it('splits into tiles that together are exactly the triangles it was given', () => {
    const geometry = sheet();
    const pieces = split(geometry, { tileSize: 250, minTriangles: 500 });
    expect(pieces.length).toBe(16);
    expect(pieces.flatMap(triangles).sort()).toEqual(triangles(geometry).sort());
    for (const piece of pieces) {
      piece.computeBoundingBox();
      const box = piece.boundingBox!;
      // Filed by centroid, so a tile reaches at most one cell past its own edges.
      expect(box.max.x - box.min.x).toBeLessThanOrEqual(250 + 8 + 1e-6);
      expect(box.max.z - box.min.z).toBeLessThanOrEqual(250 + 8 + 1e-6);
      expect(Object.keys(piece.attributes).sort()).toEqual(Object.keys(geometry.attributes).sort());
    }
  });

  it('puts tiles too sparse for a draw call of their own into one remainder', () => {
    // A dense middle and a sparse surround, like the ground's fine tier inside its coarse ring.
    const dense = sheet(500, 125);
    const sparse = sheet(2_000, 8);
    const both = new THREE.BufferGeometry();
    for (const name of ['position', 'color']) {
      const a = dense.getAttribute(name).array as Float32Array;
      const b = sparse.getAttribute(name).array as Float32Array;
      const joined = new Float32Array(a.length + b.length);
      joined.set(a);
      joined.set(b, a.length);
      both.setAttribute(name, new THREE.BufferAttribute(joined, 3));
    }
    const offset = dense.getAttribute('position').count;
    both.setIndex([...Array.from(dense.index!.array), ...Array.from(sparse.index!.array, (vertex) => vertex + offset)]);
    const pieces = split(both, { tileSize: 250, minTriangles: 500 });
    const counts = pieces.map((piece) => piece.index!.count / 3);
    // Four dense tiles, then everything else together.
    expect(counts.slice(0, -1).every((count) => count >= 500)).toBe(true);
    expect(pieces.length).toBeGreaterThanOrEqual(5);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(both.index!.count / 3);
  });

  it('gathers sparse neighbours into a square of tiles rather than one remainder as wide as the sheet', () => {
    // 64 tiles of about 60 triangles: none worth a mesh, but four of them together are.
    const pieces = split(sheet(2_000, 44), { tileSize: 250, minTriangles: 200 });
    expect(pieces.length).toBeGreaterThan(8);
    for (const piece of pieces) {
      piece.computeBoundingBox();
      expect(piece.boundingBox!.max.x - piece.boundingBox!.min.x).toBeLessThan(600);
    }
    expect(pieces.flatMap(triangles).length).toBe(44 * 44 * 2);
  });

  it('keeps triangle order within a tile', () => {
    const geometry = sheet(500, 62);
    const pieces = split(geometry, { tileSize: 250, minTriangles: 100 });
    const original = triangles(geometry);
    for (const piece of pieces) {
      const positions = triangles(piece).map((triangle) => original.indexOf(triangle));
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
  });

  it('files a triangle where it is told to, and says which source triangle each one was', () => {
    const geometry = sheet();
    const middle = (x: number, z: number) => Math.hypot(x, z) < 60;
    const { pieces, triangles: sources } = splitWithOrder(geometry, {
      tileSize: 250,
      minTriangles: 100,
      // Everything round the middle goes with the south-west corner, as a junction's
      // ribbons go with its patch.
      fileBy: (x, z, out) => {
        out.x = middle(x, z) ? -499 : x;
        out.z = middle(x, z) ? -499 : z;
      },
    });
    const original = triangles(geometry);
    const position = geometry.getAttribute('position');
    const index = geometry.index!;
    const centroidOf = (face: number) => [0, 1, 2].reduce((sum, corner) => {
      const vertex = index.getX(face * 3 + corner);
      return { x: sum.x + position.getX(vertex) / 3, z: sum.z + position.getZ(vertex) / 3 };
    }, { x: 0, z: 0 });
    const piecesHoldingMiddle = new Set<number>();
    pieces.forEach((piece, at) => {
      const faces = triangles(piece);
      expect(sources![at].length).toBe(faces.length);
      faces.forEach((face, k) => {
        const source = sources![at][k];
        expect(face).toBe(original[source]);
        const { x, z } = centroidOf(source);
        if (middle(x, z)) piecesHoldingMiddle.add(at);
      });
    });
    expect(piecesHoldingMiddle.size).toBe(1);
  });

  it('hands back what it cannot or need not split', () => {
    const small = sheet(100, 4);
    expect(split(small, { tileSize: 25, minTriangles: 500 })).toEqual([small]);
    const grouped = sheet();
    grouped.addGroup(0, grouped.index!.count, 0);
    expect(split(grouped, { tileSize: 250, minTriangles: 500 })).toEqual([grouped]);
    const oneTile = sheet(200, 50);
    expect(split(oneTile, { tileSize: 512, minTriangles: 500 })).toEqual([oneTile]);
  });
});
