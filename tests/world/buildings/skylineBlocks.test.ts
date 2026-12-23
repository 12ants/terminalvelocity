import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createSkylineBlocks, mergeSkylineCells, type SkylineBlockCell } from '@/world/buildings/skylineBlocks';

const cell = (cx: number, cz: number): SkylineBlockCell => {
  const geometry = new THREE.BoxGeometry(10, 10, 10).translate(cx * 128 + 64, 5, cz * 128 + 64);
  return { cx, cz, mesh: new THREE.Mesh(geometry) };
};

/** Where every triangle with an area stands, in the order it is drawn. */
const triangles = (geometry: THREE.BufferGeometry): string[] => {
  const position = geometry.getAttribute('position');
  const index = geometry.index!;
  const found: string[] = [];
  for (let at = 0; at < index.count; at += 3) {
    const corners = [0, 1, 2].map((corner) => new THREE.Vector3().fromBufferAttribute(position, index.getX(at + corner)));
    if (new THREE.Triangle(...corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3]).getArea() > 0) {
      found.push(corners.map((corner) => corner.toArray().join()).join(' '));
    }
  }
  return found;
};

const settleAll = (blocks: ReturnType<typeof createSkylineBlocks>, cells: SkylineBlockCell[]) => {
  blocks.touch();
  while (blocks.settle(cells));
};
const camera = new THREE.PerspectiveCamera();
const drawnAlone = ({ mesh }: SkylineBlockCell) => mesh.layers.test(camera.layers);

describe('skyline blocks', () => {
  it('merges cells into what they drew apart, normals and all', () => {
    const cells = [cell(0, 0), cell(1, 0), cell(3, 2)].map(({ mesh }) => mesh.geometry);
    const merged = mergeSkylineCells(cells);
    expect(triangles(merged)).toEqual(cells.flatMap(triangles));
    expect(Array.from(merged.getAttribute('normal').array)).toEqual(cells.flatMap((geometry) => Array.from(geometry.getAttribute('normal').array)));
  });

  it('draws each cell once: in its block, or by itself where it is the only one', () => {
    const parent = new THREE.Group();
    const blocks = createSkylineBlocks(parent, new THREE.MeshBasicMaterial());
    const cells = [cell(0, 0), cell(3, 3), cell(-1, 0), cell(-4, 3), cell(9, 9)];
    settleAll(blocks, cells);
    expect(parent.children).toHaveLength(2);
    expect(cells.map(drawnAlone)).toEqual([false, false, false, false, true]);
    // Nothing has changed, so nothing is put together again.
    const before = [...parent.children];
    settleAll(blocks, cells);
    expect(parent.children).toEqual(before);
    blocks.dispose();
    expect(parent.children).toHaveLength(0);
    expect(cells.every(drawnAlone)).toBe(true);
  });

  it('takes a released cell out of its block at once, and back in when it is far again', () => {
    const parent = new THREE.Group();
    const blocks = createSkylineBlocks(parent, new THREE.MeshBasicMaterial());
    const cells = [cell(0, 0), cell(1, 0), cell(2, 0)];
    settleAll(blocks, cells);
    const drawn = () => (parent.children as THREE.Mesh[]).flatMap(({ geometry }) => triangles(geometry));
    const rest = [cells[0], cells[2]];
    blocks.release(cells[1].mesh);
    expect(drawnAlone(cells[1])).toBe(true);
    expect(drawn()).toEqual(rest.flatMap(({ mesh }) => triangles(mesh.geometry)));
    // The block needs no new copy for it: only for a cell coming in.
    const [block] = parent.children;
    settleAll(blocks, rest);
    expect(parent.children).toEqual([block]);
    expect(drawn()).toEqual(rest.flatMap(({ mesh }) => triangles(mesh.geometry)));
    settleAll(blocks, cells);
    expect(drawnAlone(cells[1])).toBe(false);
    expect(drawn()).toHaveLength(36);
  });
});
