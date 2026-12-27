/**
 * The skyline's cells drawn a block at a time.
 *
 * A cell is what the skyline is built and faded by, and averages five hundred vertices: far
 * too little for a draw of its own, when what a draw costs a phone is mostly the script around
 * it. A view over the city drew some 36 of them. Once its cells stand still they are copied
 * into one mesh per block, which is culled as one, so a view draws a handful.
 *
 * A cell's own mesh stays as it was, still the one to ask what stands where. While its block
 * draws it, it is on a layer no camera looks at. One that has to be drawn otherwise, or not at
 * all, is taken out at once by flattening its triangles in the block. The block is put
 * together again once it has a cell to take in; until then it only carries the flat ones.
 */
import * as THREE from 'three';

import { WALLS_RENDER_ORDER } from '@/world/render/drawOrder';
/** Cells along a block's side. At 128 m a cell, half a kilometre: larger, and more of a block
 * is behind the camera than is saved in draws. */
const BLOCK_CELLS = 4;
/** Where a cell's own mesh waits while its block draws it: the cameras look at layer 0. */
export const DRAWN_BY_BLOCK_LAYER = 31;

export interface SkylineBlockCell {
  cx: number;
  cz: number;
  mesh: THREE.Mesh;
}

interface Block {
  mesh: THREE.Mesh;
  /** Each cell in it, and the part of the index that draws it. */
  members: Map<THREE.Mesh, { start: number; count: number }>;
}

export interface SkylineBlocks {
  /** Something about the cells has changed: `settle` has a look. */
  touch(): void;
  /** Hands a cell back to its own mesh, from this frame on. */
  release(mesh: THREE.Mesh): void;
  /** Puts together at most one block out of `cells`, those the plain material draws. True while
   * there may be another. */
  settle(cells: Iterable<SkylineBlockCell>): boolean;
  dispose(): void;
}

/** The geometries of `cells` in one, each cell's part of the index in its order. */
export function mergeSkylineCells(cells: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = new THREE.BufferGeometry();
  const vertices = cells.reduce((sum, cell) => sum + cell.getAttribute('position').count, 0);
  for (const name of Object.keys(cells[0].attributes)) {
    const { itemSize } = cells[0].getAttribute(name);
    const array = new Float32Array(vertices * itemSize);
    let at = 0;
    for (const cell of cells) {
      const from = cell.getAttribute(name).array;
      array.set(from, at);
      at += from.length;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(array, itemSize));
  }
  const indices = cells.reduce((sum, cell) => sum + cell.index!.count, 0);
  const index = vertices > 65_535 ? new Uint32Array(indices) : new Uint16Array(indices);
  let at = 0;
  let base = 0;
  for (const cell of cells) {
    const from = cell.index!.array;
    for (let i = 0; i < from.length; i += 1) index[at + i] = from[i] + base;
    at += from.length;
    base += cell.getAttribute('position').count;
  }
  merged.setIndex(new THREE.BufferAttribute(index, 1));
  merged.computeBoundingSphere();
  return merged;
}

export function createSkylineBlocks(parent: THREE.Object3D, material: THREE.Material): SkylineBlocks {
  const blocks = new Map<string, Block>();
  const blockOf = new WeakMap<THREE.Mesh, Block>();
  let settled = true;

  const release = (mesh: THREE.Mesh) => {
    const block = blockOf.get(mesh);
    if (!block) return;
    const { start, count } = block.members.get(mesh)!;
    const index = block.mesh.geometry.index!;
    index.array.fill(0, start, start + count);
    index.addUpdateRange(start, count);
    index.needsUpdate = true;
    block.members.delete(mesh);
    blockOf.delete(mesh);
    mesh.layers.set(0);
    settled = false;
  };

  const remove = (key: string, block: Block) => {
    for (const mesh of block.members.keys()) {
      blockOf.delete(mesh);
      mesh.layers.set(0);
    }
    block.mesh.removeFromParent();
    block.mesh.geometry.dispose();
    blocks.delete(key);
  };

  return {
    touch() {
      settled = false;
    },
    release,
    settle(cells) {
      if (settled) return false;
      const wanted = new Map<string, THREE.Mesh[]>();
      for (const { cx, cz, mesh } of cells) {
        const key = `${Math.floor(cx / BLOCK_CELLS)}:${Math.floor(cz / BLOCK_CELLS)}`;
        const members = wanted.get(key);
        if (members) members.push(mesh);
        else wanted.set(key, [mesh]);
      }
      for (const [key, block] of blocks) if (!wanted.has(key)) remove(key, block);
      for (const [key, meshes] of wanted) {
        const block = blocks.get(key);
        // A lone cell is a draw either way.
        if (block ? block.members.size === meshes.length && meshes.every((mesh) => block.members.has(mesh)) : meshes.length < 2) continue;
        if (block) remove(key, block);
        if (meshes.length < 2) continue;
        const mesh = new THREE.Mesh(mergeSkylineCells(meshes.map((cell) => cell.geometry)), material);
        mesh.name = `world:skyline-block:${key}`;
        mesh.renderOrder = WALLS_RENDER_ORDER;
        mesh.receiveShadow = true;
        mesh.matrixAutoUpdate = false;
        const next: Block = { mesh, members: new Map() };
        let start = 0;
        for (const cell of meshes) {
          const { count } = cell.geometry.index!;
          next.members.set(cell, { start, count });
          start += count;
          blockOf.set(cell, next);
          cell.layers.set(DRAWN_BY_BLOCK_LAYER);
          // Off the graphics card only: three sends it again should the cell be drawn alone.
          cell.geometry.dispose();
        }
        parent.add(mesh);
        blocks.set(key, next);
        return true;
      }
      settled = true;
      return false;
    },
    dispose() {
      for (const [key, block] of blocks) remove(key, block);
    },
  };
}
