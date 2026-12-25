/**
 * The trees out to the haze, gathered from their cells into one batch a shape.
 *
 * A cell of far trees is 512 m a side, so the three or four the camera sees any of were drawn
 * whole: six trees in ten of those stood behind the camera, beside the view, past the fog or
 * inside the near trees' edge, and cost all their vertices to come to nothing. So the cells
 * are only kept, and what is drawn is a copy of the trees one can see.
 *
 * A wood is also thinned with distance. Two hundred metres off its trees stand behind one
 * another ten deep, and the back of that is only seen as there being no gap: fewer and wider
 * ones leave none either. Trees outside a wood are never left out, since each of those is
 * seen for itself.
 */
import * as THREE from 'three';

import { VIEW_MOVE, type ViewWatch } from '@/world/render/viewWatch';

/** Where on a far batch's userData its trees' ranks are: 0 for one that always stands, or
 * 0 to 1 for a wood's, the highest left out first (woodShareAt). */
export const FAR_TREE_RANKS_KEY = 'farTreeRanks';

/** Metres out to which a wood is whole, those by which it has thinned out, and the share of
 * its trees that then still stand. */
const THIN_FROM = 140;
const THIN_TO = 420;
const LEAST_SHARE = 0.4;
/** A tree shrinks away over this much of the share before it is left out, or a wood's edge
 * would lose whole trees each time they are gathered. */
const SHRINK_BAND = 0.12;

/** Half the size of the box a tree is looked for by, metres: no crown is taller or wider. */
const TREE_BOUNDS = { wide: 8, tall: 12 } as const;
/** Frames between gathers while trees are coming in one by one (nearTrees.ts). */
const ARRIVING_FRAMES = 6;

/** The share of a wood's trees that stand `distance` metres from the player. */
export function woodShareAt(distance: number): number {
  const t = Math.min(1, Math.max(0, (distance - THIN_FROM) / (THIN_TO - THIN_FROM)));
  return 1 - (1 - LEAST_SHARE) * t;
}

/** How wide the tree of `rank` is drawn at `distance`, over its own width: 0 where it is left
 * out. Those that stand make up the width of those that do not. */
export function farTreeWidth(rank: number, distance: number): number {
  if (rank <= 0) return 1;
  const share = woodShareAt(distance);
  if (share >= 1) return 1;
  // The band lies above the rank, squeezed so that at a share of 1 the last is whole.
  const left = Math.min(1, (share - rank * (1 - SHRINK_BAND)) / SHRINK_BAND);
  return left <= 0 ? 0 : left / Math.sqrt(share);
}

export interface FarTrees {
  group: THREE.Group;
  /** Gathers what `watch` sees of the batches in `sources` past `inner` metres round the
   * player at (x, z), when what is drawn is out of date: `view` is another, or a batch or a
   * tree has come. True when it did. The sources are left hidden by their owners. */
  update(sources: Iterable<THREE.InstancedMesh>, watch: ViewWatch, view: number, x: number, z: number, inner: number): boolean;
  dispose(): void;
}

export function createFarTrees(): FarTrees {
  const group = new THREE.Group();
  group.name = 'world:far-trees-in-view';
  const drawn = new Map<string, THREE.InstancedMesh>();
  let seen = { view: -1, inner: -1, ids: -1, counts: -1 };
  let framesSince = 0;

  /** The batch `source`'s trees are drawn in, with room for `room`. */
  const batchFor = (source: THREE.InstancedMesh, room: number): THREE.InstancedMesh => {
    const before = drawn.get(source.name);
    if (before && before.instanceMatrix.count >= room) return before;
    // The shapes are shared by every far batch and never freed with one.
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, Math.max(256, 2 ** Math.ceil(Math.log2(room))));
    mesh.name = `world:far-trees-in-view:${source.name.slice(source.name.lastIndexOf(':') + 1)}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3);
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.matrixAutoUpdate = false;
    // What is in it is in view already, and a ray would test a sphere from an older gather.
    mesh.frustumCulled = false;
    mesh.raycast = () => {};
    if (before) {
      group.remove(before);
      before.dispose();
    }
    group.add(mesh);
    drawn.set(source.name, mesh);
    return mesh;
  };

  const gather = (named: ReadonlyMap<string, THREE.InstancedMesh[]>, watch: ViewWatch, x: number, z: number, inner: number) => {
    for (const [name, mesh] of drawn) if (!named.has(name)) mesh.visible = false;
    for (const sources of named.values()) {
      // Whole, so that a wood walked into does not make a new batch every few steps.
      const mesh = batchFor(sources[0], sources.reduce((sum, source) => sum + source.instanceMatrix.count, 0));
      const matrices = mesh.instanceMatrix.array;
      const colors = mesh.instanceColor!.array;
      let to = 0;
      for (const source of sources) {
        const from = source.instanceMatrix.array;
        const tints = source.instanceColor!.array;
        const ranks = source.userData[FAR_TREE_RANKS_KEY] as Float32Array | undefined;
        for (let index = 0; index < source.count; index += 1) {
          const at = index * 16;
          const px = from[at + 12];
          const py = from[at + 13];
          const pz = from[at + 14];
          const distance = Math.hypot(px - x, pz - z);
          if (distance < inner) continue;
          const width = farTreeWidth(ranks ? ranks[index] : 0, distance);
          if (width <= 0) continue;
          if (!watch.sees(px, py + TREE_BOUNDS.tall, pz, TREE_BOUNDS.wide, TREE_BOUNDS.tall, TREE_BOUNDS.wide)) continue;
          const out = to * 16;
          for (let word = 0; word < 16; word += 1) matrices[out + word] = from[at + word];
          if (width !== 1) {
            // Its own x and z axes; one still going shrinks into the ground as well.
            const tall = Math.min(1, width);
            for (let word = 0; word < 3; word += 1) {
              matrices[out + word] *= width;
              matrices[out + 4 + word] *= tall;
              matrices[out + 8 + word] *= width;
            }
          }
          for (let word = 0; word < 3; word += 1) colors[to * 3 + word] = tints[index * 3 + word];
          to += 1;
        }
      }
      mesh.count = to;
      mesh.visible = to > 0;
      for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
        attribute.clearUpdateRanges();
        if (!to) continue;
        attribute.addUpdateRange(0, to * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  };

  return {
    group,
    update(sources, watch, view, x, z, inner) {
      framesSince += 1;
      const named = new Map<string, THREE.InstancedMesh[]>();
      let ids = 0;
      let counts = 0;
      for (const mesh of sources) {
        const same = named.get(mesh.name);
        if (same) same.push(mesh);
        else named.set(mesh.name, [mesh]);
        // Ids only go up: no later set of batches adds up to the same (nearTrees.ts).
        ids += mesh.id;
        counts += mesh.count;
      }
      const arrived = counts !== seen.counts && framesSince >= ARRIVING_FRAMES;
      if ((view === seen.view || !watch.outgrown(seen.view)) && !arrived && ids === seen.ids && inner === seen.inner) return false;
      seen = { view, inner, ids, counts };
      framesSince = 0;
      // The player goes this much further before the view is outgrown.
      gather(named, watch, x, z, inner - VIEW_MOVE);
      return true;
    },
    dispose() {
      for (const mesh of drawn.values()) mesh.dispose();
      drawn.clear();
      group.clear();
    },
  };
}
