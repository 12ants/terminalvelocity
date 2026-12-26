/**
 * The trees drawn in full, gathered from their cells into one batch for the trunks and one
 * a form, and what lies at their feet the same way.
 *
 * A cell of trees is 256 m, and is drawn in full to some 130 m from the player: of the
 * thousands standing in the cells that circle touches, one in ten was near enough to show,
 * and the rest were folded away in the vertex shader after costing all their vertices, once
 * on screen and again in the shadow map. So the cells are only kept, as what the props are
 * read off and knocked over in, and what is drawn is a copy of those within reach: a fifth of
 * the vertices and of the draws, which is what a wood twice as dense is paid for with.
 *
 * Two trees in three of those stand behind the camera or beside it. Those in view are put
 * first in each batch, and the picture draws that many; the shadow map draws all of them, for
 * the shadow a tree behind the camera throws into view.
 */
import * as THREE from 'three';

import { INSPECTION_USER_DATA_KEY } from '@/world/inspection';
import { TREE_KEYS_KEY } from '@/world/props/farTrees';

/** Metres the player moves before the trees round them are gathered again, and so how much
 * further than they show they are gathered. A shorter way is copied more often; a longer one
 * draws a wider ring of trees that nobody sees. */
export const GATHER_SLACK = 20;
/** Frames between gathers while trees are coming in one by one: each uploads the whole batch,
 * and the dissolve hides a wait of a few frames. */
const ARRIVING_FRAMES = 6;
/** How far the camera turns, radians, or moves, metres, before the trees in view are told
 * apart again (a lens that widens, as it does with speed, counts as a turn), and the margin at the edge of the view that lasts for: metres for a tree's own
 * reach and the move, and a share of its distance for the turn. */
const VIEW_TURN = 8 * Math.PI / 180;
const VIEW_MOVE = 5;
const VIEW_MARGIN = 20;
const VIEW_MARGIN_PER_METER = 0.16;
/** Added to the box round the trunks' feet, metres: no crown is taller or wider. */
const TREE_BOUNDS = 24;

export interface NearTrees {
  group: THREE.Group;
  /** Gathers what stands within `reach` of (x, z) from the batches in `sources` when what is
   * drawn is out of date: the player has moved, a batch has come or gone, or a tree has come
   * in or been knocked over. True when it did. The sources are left hidden by their owners. */
  update(sources: Iterable<THREE.InstancedMesh>, x: number, z: number, reach: number): boolean;
  /** Whether the last gather had, or took away, anything that throws a shadow. */
  shadowsMoved(): boolean;
  /** Whether the tree of this key (treeKey) is among those gathered. */
  draws(key: number): boolean;
  /** Puts the trees `camera` sees first, when it has turned or moved far enough. */
  look(camera: THREE.Camera): void;
  dispose(): void;
}

/** One batch drawn: what was gathered for it, and how many of them the picture draws. */
interface DrawnBatch {
  mesh: THREE.InstancedMesh;
  matrices: Float32Array;
  colors: Float32Array | null;
  gathered: number;
}

export function createNearTrees(): NearTrees {
  const group = new THREE.Group();
  group.name = 'world:near-trees';
  const drawn = new Map<string, DrawnBatch>();
  const keysDrawn = new Set<number>();
  const seen = { at: new THREE.Vector3(Infinity, 0, 0), toward: new THREE.Vector3(), across: 0, up: 0, stale: true };
  let gathered = { x: Infinity, z: Infinity, reach: -1, batches: -1, counts: -1, poses: -1 };
  let framesSince = 0;
  let shadowsMoved = false;
  const throwing = () => [...drawn.values()].some(({ mesh, gathered: count }) => mesh.castShadow && count > 0);

  /** The batch `source`'s trees are drawn in, with room for `room`. */
  const batchFor = (source: THREE.InstancedMesh, room: number): DrawnBatch => {
    const before = drawn.get(source.name);
    if (before && before.mesh.instanceMatrix.count >= room) return before;
    // Doubled, or walking into a wood made a new batch every few steps.
    const capacity = Math.max(64, 2 ** Math.ceil(Math.log2(room)));
    // Its own copy of the model: a source's is disposed of with it.
    const mesh = new THREE.InstancedMesh(before?.mesh.geometry ?? source.geometry.clone(), source.material, capacity);
    mesh.name = `world:near-trees:${source.name.slice(source.name.lastIndexOf(':') + 1)}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (source.instanceColor) {
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = source.receiveShadow;
    const record: unknown = source.userData[INSPECTION_USER_DATA_KEY];
    if (record) mesh.userData[INSPECTION_USER_DATA_KEY] = record;
    mesh.matrixAutoUpdate = false;
    mesh.boundingSphere = new THREE.Sphere();
    mesh.boundingBox = new THREE.Box3();
    const batch: DrawnBatch = {
      mesh, matrices: new Float32Array(capacity * 16), colors: source.instanceColor ? new Float32Array(capacity * 3) : null, gathered: 0,
    };
    let inView = 0;
    mesh.onBeforeShadow = () => {
      inView = mesh.count;
      mesh.count = batch.gathered;
    };
    mesh.onAfterShadow = () => { mesh.count = inView; };
    if (before) {
      group.remove(before.mesh);
      before.mesh.dispose();
    }
    group.add(mesh);
    drawn.set(source.name, batch);
    return batch;
  };

  const gather = (sources: ReadonlyMap<string, THREE.InstancedMesh[]>, x: number, z: number, reach: number) => {
    const reachSq = reach * reach;
    keysDrawn.clear();
    for (const [name, batch] of drawn) if (!sources.has(name)) batch.gathered = 0;
    for (const meshes of sources.values()) {
      const near = meshes.map((source) => {
        const at = source.instanceMatrix.array;
        // Never uploaded, so the renderer never clears what a tree going over adds to them.
        source.instanceMatrix.clearUpdateRanges();
        const within: number[] = [];
        for (let index = 0; index < source.count; index += 1) {
          if ((at[index * 16 + 12] - x) ** 2 + (at[index * 16 + 14] - z) ** 2 <= reachSq) within.push(index);
        }
        return within;
      });
      const batch = batchFor(meshes[0], near.reduce((sum, within) => sum + within.length, 0));
      const { mesh, matrices, colors } = batch;
      const box = mesh.boundingBox!.makeEmpty();
      let to = 0;
      meshes.forEach((source, which) => {
        const from = source.instanceMatrix.array;
        const tints = source.instanceColor?.array;
        const keys = source.userData[TREE_KEYS_KEY] as Float64Array | undefined;
        for (const index of near[which]) {
          copyWords(from, index, matrices, to, 16);
          if (keys) keysDrawn.add(keys[index]);
          if (colors && tints) copyWords(tints, index, colors, to, 3);
          box.expandByPoint(_at.set(from[index * 16 + 12], from[index * 16 + 13], from[index * 16 + 14]));
          to += 1;
        }
      });
      batch.gathered = to;
      if (to) box.expandByScalar(TREE_BOUNDS).getBoundingSphere(mesh.boundingSphere!);
    }
  };

  /** Writes a batch's buffers, the trees in view first. */
  const sort = ({ mesh, matrices, colors, gathered: count }: DrawnBatch) => {
    // Shown while any is gathered, though none be in view: the shadow map skips what is hidden.
    mesh.visible = count > 0;
    if (!count) {
      mesh.count = 0;
      return;
    }
    let first = 0;
    let last = count;
    for (let index = 0; index < count; index += 1) {
      _at.set(matrices[index * 16 + 12], matrices[index * 16 + 13], matrices[index * 16 + 14]);
      const margin = VIEW_MARGIN + _at.distanceTo(seen.at) * VIEW_MARGIN_PER_METER;
      const inView = frustum.planes.every((plane) => plane.distanceToPoint(_at) > -margin);
      const to = inView ? first++ : --last;
      copyWords(matrices, index, mesh.instanceMatrix.array, to, 16);
      if (colors) copyWords(colors, index, mesh.instanceColor!.array, to, 3);
    }
    mesh.count = first;
    for (const attribute of [mesh.instanceMatrix, mesh.instanceColor]) {
      if (!attribute) continue;
      attribute.clearUpdateRanges();
      // The rest of them are only for the shadow map.
      attribute.addUpdateRange(0, (mesh.castShadow ? count : first) * attribute.itemSize);
      if (mesh.castShadow || first) attribute.needsUpdate = true;
    }
  };

  return {
    group,
    update(batches, x, z, reach) {
      framesSince += 1;
      const sources = new Map<string, THREE.InstancedMesh[]>();
      let ids = 0;
      let counts = 0;
      let poses = 0;
      for (const mesh of batches) {
        const named = sources.get(mesh.name);
        if (named) named.push(mesh);
        else sources.set(mesh.name, [mesh]);
        // Ids only ever go up, so no other set of batches made since adds up to the same but
        // by one going and an older one coming back, which none does.
        ids += mesh.id;
        counts += mesh.count;
        // Bumped by each upload asked for, which for a tree is a new pose (applyPropTransform).
        poses += mesh.instanceMatrix.version;
      }
      const moved = Math.hypot(x - gathered.x, z - gathered.z) > GATHER_SLACK;
      const changed = ids !== gathered.batches || reach !== gathered.reach || poses !== gathered.poses;
      const arrived = counts !== gathered.counts && framesSince >= ARRIVING_FRAMES;
      if (!moved && !changed && !arrived) return false;
      const before = throwing();
      gather(sources, x, z, reach + GATHER_SLACK);
      shadowsMoved = before || throwing();
      gathered = { x, z, reach, batches: ids, counts, poses };
      framesSince = 0;
      seen.stale = true;
      return true;
    },
    shadowsMoved: () => shadowsMoved,
    draws: (key) => keysDrawn.has(key),
    look(camera) {
      _at.setFromMatrixPosition(camera.matrixWorld);
      _toward.setFromMatrixColumn(camera.matrixWorld, 2).normalize();
      const across = Math.atan(1 / camera.projectionMatrix.elements[0]);
      const up = Math.atan(1 / camera.projectionMatrix.elements[5]);
      if (!seen.stale && _toward.angleTo(seen.toward) + Math.max(Math.abs(across - seen.across), Math.abs(up - seen.up)) < VIEW_TURN && _at.distanceTo(seen.at) < VIEW_MOVE) return;
      seen.at.copy(_at);
      seen.toward.copy(_toward);
      seen.across = across;
      seen.up = up;
      seen.stale = false;
      frustum.setFromProjectionMatrix(
        _viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem, camera.reversedDepth,
      );
      for (const batch of drawn.values()) sort(batch);
    },
    dispose() {
      for (const { mesh } of drawn.values()) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      drawn.clear();
      group.clear();
    },
  };
}

function copyWords(from: ArrayLike<number>, index: number, out: THREE.TypedArray, to: number, words: number): void {
  for (let word = 0; word < words; word += 1) out[to * words + word] = from[index * words + word];
}

const _at = new THREE.Vector3();
const _toward = new THREE.Vector3();
const _viewProjection = new THREE.Matrix4();
const frustum = new THREE.Frustum();
