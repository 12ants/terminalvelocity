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
 *
 * Up close a tree is left out only when the near trees (nearTrees.ts) are drawing that very
 * one. Left out by distance alone, a wood dissolved ahead of a player who had outrun the near
 * trees, which are built a cell at a time, and nothing stood in its place.
 */
import * as THREE from 'three';

import { VIEW_MOVE, type ViewWatch } from '@/world/render/viewWatch';

/** Where on a far batch's userData its trees' ranks are: 0 for one that always stands, or
 * 0 to 1 for a wood's, the highest left out first (woodShareAt). */
export const FAR_TREE_RANKS_KEY = 'farTreeRanks';

/** Where on a batch's userData its trees' keys are (treeKey), near or far: told by where a tree
 * was planted, since one knocked over lies somewhere else. */
export const TREE_KEYS_KEY = 'treeKeys';

/** The tree planted at (x, z), to the centimetre, as a number of its own within 50 km. */
export const treeKey = (x: number, z: number): number =>
  Math.round((x + 50_000) * 100) * 1e7 + Math.round((z + 50_000) * 100);

/** Metres out to which a wood is whole at the least, those by which it has thinned out, and the share of
 * its trees that then still stand. */
const THIN_FROM = 140;
const THIN_OVER = 280;
const LEAST_SHARE = 0.4;
/** A tree shrinks away over this much of the share before it is left out, or a wood's edge
 * would lose whole trees each time they are gathered. */
const SHRINK_BAND = 0.12;

/** Half the size of the box a tree is looked for by, metres: no crown is taller or wider. */
const TREE_BOUNDS = { wide: 8, tall: 12 } as const;

/** The share of a wood's trees that stand `distance` metres from the player, all of them out
 * to `wholeTo`. */
export function woodShareAt(distance: number, wholeTo = 0): number {
  const t = Math.min(1, Math.max(0, (distance - Math.max(THIN_FROM, wholeTo)) / THIN_OVER));
  return 1 - (1 - LEAST_SHARE) * t;
}

/** How wide the tree of `rank` is drawn at `distance`, over its own width: 0 where it is left
 * out. Those that stand make up the width of those that do not. */
export function farTreeWidth(rank: number, distance: number, wholeTo = 0): number {
  if (rank <= 0) return 1;
  const share = woodShareAt(distance, wholeTo);
  if (share >= 1) return 1;
  // The band lies above the rank, squeezed so that at a share of 1 the last is whole.
  const left = Math.min(1, (share - rank * (1 - SHRINK_BAND)) / SHRINK_BAND);
  return left <= 0 ? 0 : left / Math.sqrt(share);
}

/** What the near side of the edge has to say of a tree, by its key. */
export interface TreesTaken {
  /** Moves whenever an answer may be another. */
  revision: number;
  /** The furthest the near trees may have one, metres: a wood thinned short of it would lose
   * trees or gain them as the near ones took over. */
  reach: number;
  /** The near trees are drawing it. */
  drawnNear(key: number): boolean;
  /** It gave way to a lamp or a bench, and stands nowhere. */
  cleared(key: number): boolean;
}

export interface FarTrees {
  group: THREE.Group;
  /** Gathers what `watch` sees of the batches in `sources`, less what is `taken`, round the
   * player at (x, z), when what is drawn is out of date: `view` is another, or a batch or a
   * tree has come. A tree outside a wood is another model near and far, and the two dissolve
   * into each other past `inner` metres. True when it did. The sources are left hidden by
   * their owners. */
  update(sources: Iterable<THREE.InstancedMesh>, watch: ViewWatch, view: number, x: number, z: number, inner: number, taken: TreesTaken): boolean;
  dispose(): void;
}

/** `fading` draws the trees dissolving into their near model; the rest have their sources'. */
export function createFarTrees(fading: THREE.Material): FarTrees {
  const group = new THREE.Group();
  group.name = 'world:far-trees-in-view';
  const drawn = new Map<string, THREE.InstancedMesh>();
  let seen = { view: -1, inner: -1, ids: -1, counts: -1, taken: -1 };
  /** How many of each source's trees the last gather had gone through. */
  const gone = new Map<THREE.InstancedMesh, number>();

  /** The batch `source`'s trees are drawn in, with room for `room`. */
  const batchFor = (source: THREE.InstancedMesh, room: number, material: THREE.Material): THREE.InstancedMesh => {
    const shape = source.name.slice(source.name.lastIndexOf(':') + 1);
    const name = `world:far-trees-in-view:${shape}${material === fading ? ':fading' : ''}`;
    const before = drawn.get(name);
    if (before && before.instanceMatrix.count >= room) return before;
    // The shapes are shared by every far batch and never freed with one.
    const mesh = new THREE.InstancedMesh(source.geometry, material, Math.max(256, 2 ** Math.ceil(Math.log2(room))));
    mesh.name = name;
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
    drawn.set(name, mesh);
    return mesh;
  };

  /** Draws `count` of a batch, of which those from `from` on are new. */
  const upload = (mesh: THREE.InstancedMesh, count: number, from = 0) => {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count === from) return;
    for (const attribute of [mesh.instanceMatrix, mesh.instanceColor!]) {
      // One not uploaded yet, since nothing of the batch was in view, keeps its range.
      if (!from) attribute.clearUpdateRanges();
      attribute.addUpdateRange(from * attribute.itemSize, (count - from) * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  };

  const gather = (named: ReadonlyMap<string, THREE.InstancedMesh[]>, watch: ViewWatch, x: number, z: number, inner: number, taken: TreesTaken, arrivedOnly: boolean) => {
    if (!arrivedOnly) {
      for (const mesh of drawn.values()) mesh.visible = false;
      gone.clear();
    }
    for (const sources of named.values()) {
      // Whole, so that a wood walked into does not make a new batch every few steps.
      const whole = { mesh: batchFor(sources[0], sources.reduce((sum, source) => sum + source.instanceMatrix.count, 0), sources[0].material as THREE.Material), to: 0 };
      const before = arrivedOnly ? whole.mesh.count : 0;
      whole.to = before;
      // Found first, for the room: they are few, and most often none.
      const dissolving: Array<[THREE.InstancedMesh, number]> = [];
      const put = (batch: { mesh: THREE.InstancedMesh; to: number }, source: THREE.InstancedMesh, index: number, width: number) => {
        const from = source.instanceMatrix.array;
        const tints = source.instanceColor!.array;
        const matrices = batch.mesh.instanceMatrix.array;
        const colors = batch.mesh.instanceColor!.array;
        const at = index * 16;
        const out = batch.to * 16;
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
        for (let word = 0; word < 3; word += 1) colors[batch.to * 3 + word] = tints[index * 3 + word];
        batch.to += 1;
      };
      for (const source of sources) {
        const from = source.instanceMatrix.array;
        const keys = source.userData[TREE_KEYS_KEY] as Float64Array;
        const ranks = source.userData[FAR_TREE_RANKS_KEY] as Float32Array | undefined;
        const start = gone.get(source) ?? 0;
        gone.set(source, source.count);
        for (let index = start; index < source.count; index += 1) {
          const at = index * 16;
          const px = from[at + 12];
          const py = from[at + 13];
          const pz = from[at + 14];
          const distance = Math.hypot(px - x, pz - z);
          const rank = ranks ? ranks[index] : 0;
          const width = farTreeWidth(rank, distance, taken.reach);
          if (width <= 0) continue;
          if (!watch.sees(px, py + TREE_BOUNDS.tall, pz, TREE_BOUNDS.wide, TREE_BOUNDS.tall, TREE_BOUNDS.wide)) continue;
          const key = keys[index];
          if (taken.cleared(key)) continue;
          if (!taken.drawnNear(key)) put(whole, source, index, width);
          else if (rank <= 0 && distance >= inner) dissolving.push([source, index]);
        }
      }
      upload(whole.mesh, whole.to, before);
      if (!dissolving.length) continue;
      // Those just come are few, and few of them on the edge: the whole gather finds them all.
      if (arrivedOnly) return false;
      const faded = { mesh: batchFor(sources[0], dissolving.length, fading), to: 0 };
      for (const [source, index] of dissolving) put(faded, source, index, 1);
      upload(faded.mesh, faded.to);
    }
    return true;
  };

  return {
    group,
    update(sources, watch, view, x, z, inner, taken) {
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
      const same = !watch.outgrown(seen.view) && ids === seen.ids && inner === seen.inner && taken.revision === seen.taken;
      if (same && counts === seen.counts) return false;
      // The same view of the same batches, of which more has come in: only that is added, which
      // is little enough to do each frame, and so for the trees to come a few at a time.
      if (same && counts > seen.counts && gather(named, watch, x, z, inner - VIEW_MOVE, taken, true)) {
        seen.counts = counts;
        return true;
      }
      seen = { view, inner, ids, counts, taken: taken.revision };
      // The player goes this much further before the view is outgrown.
      gather(named, watch, x, z, inner - VIEW_MOVE, taken, false);
      return true;
    },
    dispose() {
      for (const mesh of drawn.values()) mesh.dispose();
      drawn.clear();
      group.clear();
    },
  };
}
