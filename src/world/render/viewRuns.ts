/**
 * Drawing only the part of the world's large meshes that is in view.
 *
 * The ground, the landuse, the roads, their paint and the water are merged into tiles a
 * kilometre a side, or into one mesh, so that they are few draws. Three culls a mesh whole: with
 * the haze at 430 m, eight in ten of the 215 000 triangles in a frame in the middle of
 * Stockholm (in tiles of 400 m then) stood behind the camera, beside the view or past the haze. Smaller tiles would
 * leave them out for more draws, which a phone has no more room for.
 *
 * So a mesh's triangles are taken in runs, as they lie: merged polygon by polygon and road by
 * road, neighbours follow one another. A run has a box, and what is drawn is an index of the
 * runs in view, written again when the view has changed (viewWatch.ts), a few meshes a frame.
 * The order is the mesh's own, which coplanar triangles are painted over each other by.
 *
 * What stands in rows of one model (lamp posts, signals, piers, bins) goes the same way, an
 * instance for a run: those in view are drawn, off a copy with them first.
 *
 * And what is thinner than a part of a pixel is left out (ViewDetail): of the triangles in
 * view in the middle of Stockholm two in three were over 200 m off, most of them lines of paint
 * and kerbs' sides under a tenth of a pixel, each worked out in full all the same.
 *
 * Only the renderer sees it: the mesh has all it was given back once the frame is drawn, for
 * the inspector's rays, and the shadow map draws it whole, for what throws a shadow into view
 * from outside it.
 */
import * as THREE from 'three';
import type { ViewWatch } from './viewWatch';

/** Triangles in a run. Fewer hug the view closer and take longer to go through: at 32 a frame
 * had a tenth more triangles, and at 16 going through 220 000 takes half a millisecond. */
const RUN_TRIANGLES = 16;
/** A smaller mesh is drawn whole. */
const LEAST_TRIANGLES = 400;
/** As are fewer triangles than this in all the instances of one. */
const LEAST_INSTANCED = 600;
/** Triangles measured a frame, of the meshes there are since: a whole tile of them in one
 * was ten milliseconds of a phone's frame. */
const MEASURED_PER_FRAME = 3_000;
/** Bytes of indices and instances written a frame while what is drawn is not outgrown. All of
 * it at once is half a megabyte, each time the camera has turned a few degrees. */
export const PICKED_BYTES_PER_FRAME = 64 * 1024;
/** Frames between the walks that find the meshes there are. */
const FIND_FRAMES = 20;

/** What of a mesh is given up with distance, as `userData.viewDetail`: metres across, of all of
 * it, or of what stands upright in it (the kerb's side under a pavement). */
export interface ViewDetail {
  size?: number;
  uprightSize?: number;
}
/** Of a pixel, the least across that is drawn. What is left of the colour of a line that thin
 * is lost in the haze, where the frame has as few lines as the PS2 look's. */
const LEAST_PIXELS = 0.25;
/** The upward part of a normal under which a triangle stands upright. */
const UPRIGHT = 0.5;

export interface ViewRuns {
  /** Before a render: puts what `view` sees of the meshes under `roots` in their place, or
   * what an earlier view did that is not outgrown, once `bytes` have been written. `focal` is
   * how many pixels a metre is across, a metre away; Infinity leaves nothing out for its size. */
  before(roots: readonly THREE.Object3D[], watch: ViewWatch, view: number, bytes?: number, focal?: number): void;
  /** After it: gives the meshes their whole geometry back. */
  after(): void;
}

interface Cut {
  whole: THREE.BufferGeometry;
  /** The whole one's attributes with an index of its own. */
  shown: THREE.BufferGeometry;
  index: THREE.BufferAttribute;
  /** Every corner in order: the whole's own index, or the numbers from 0. */
  corners: Uint16Array | Uint32Array;
  /** The middle and half the size of each run's box, six numbers a run. */
  boxes: Float32Array;
  /** How many corners the boxes are measured to, and the versions of what they are measured
   * from. */
  boxed: number;
  measured: number;
  view: number;
  count: number;
  /** Whether everything lies behind the runs in view in `index`, for the shadow map. */
  casts: boolean;
  detail: ViewDetail;
  /** Where the upright triangles begin in `corners`, behind the others; null while they are
   * being told apart, `sorted` corners in. */
  upright: number | null;
  sorted: number;
  front: number;
  back: number;
}

/** The instances of a mesh, those in view first. */
interface Sorted {
  /** The model, with what it is told of each instance (which lamp is out) sorted along; the
   * mesh's own where it is told nothing. */
  geometry: THREE.BufferGeometry;
  whole: THREE.BufferGeometry;
  /** What is told an instance, as it was given and as sorted. */
  pairs: Array<{ from: THREE.InstancedBufferAttribute; to: THREE.InstancedBufferAttribute }>;
  matrices: THREE.InstancedBufferAttribute;
  colors: THREE.InstancedBufferAttribute | null;
  /** What it was sorted from, and for which view. */
  versions: number;
  given: number;
  view: number;
  count: number;
}

const isMeasured = (cut: Cut | undefined): boolean => !!cut && cut.boxed === cut.corners.length;

const hooked = new WeakSet<THREE.Mesh>();
const shownCuts = new WeakMap<THREE.BufferGeometry, Cut>();

const versionOf = (geometry: THREE.BufferGeometry): number =>
  (geometry.attributes.position as THREE.BufferAttribute).version + (geometry.index?.version ?? 0);

/** Whether the renderer draws `mesh`'s instances as they stand in its buffers. */
function isPlainInstanced(mesh: THREE.InstancedMesh): boolean {
  const { geometry, instanceMatrix } = mesh;
  const position = geometry.attributes.position as THREE.BufferAttribute | undefined;
  if (!position || instanceMatrix.usage !== THREE.StaticDrawUsage || mesh.morphTexture || !mesh.matrixWorld.equals(IDENTITY)
    || ((geometry.index ?? position).count / 3) * instanceMatrix.count < LEAST_INSTANCED || !castsPlainly(mesh)) return false;
  return Object.values(geometry.attributes).every((attribute) => !(attribute as Partial<THREE.InterleavedBufferAttribute>).isInterleavedBufferAttribute);
}

/** Someone else's hook would be overwritten by the one that casts a mesh whole. */
const castsPlainly = (mesh: THREE.Mesh): boolean =>
  !mesh.castShadow || hooked.has(mesh) || mesh.onBeforeShadow === THREE.Object3D.prototype.onBeforeShadow;

/** Whether the renderer draws all of `mesh`'s triangles as they stand in its buffers. */
function isPlain(mesh: THREE.Mesh): boolean {
  if ((mesh as Partial<THREE.SkinnedMesh>).isSkinnedMesh
    || (mesh as Partial<THREE.BatchedMesh>).isBatchedMesh || Array.isArray(mesh.material)) return false;
  const { geometry } = mesh;
  const position = geometry.attributes.position as THREE.BufferAttribute | undefined;
  return !!position && !(position as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
    && position.usage === THREE.StaticDrawUsage && !geometry.groups.length && !geometry.morphAttributes.position
    && geometry.drawRange.start === 0 && geometry.drawRange.count === Infinity
    && (geometry.index ?? position).count >= LEAST_TRIANGLES * 3
    && mesh.matrixWorld.equals(IDENTITY)
    && castsPlainly(mesh);
}

function cutOf(whole: THREE.BufferGeometry, casts: boolean, detail: ViewDetail): Cut {
  const position = whole.attributes.position as THREE.BufferAttribute;
  const total = (whole.index ?? position).count;
  const Corners = position.count > 65_535 ? Uint32Array : Uint16Array;
  const own = whole.index?.array;
  const sorts = !!detail.uprightSize;
  const corners = own instanceof Corners && !sorts ? own : own && !sorts ? Corners.from(own) : new Corners(total);
  if (!whole.index && !sorts) for (let corner = 0; corner < total; corner += 1) corners[corner] = corner;
  const boxes = new Float32Array(Math.ceil(total / (RUN_TRIANGLES * 3)) * 6);
  const index = new THREE.BufferAttribute(new Corners(casts ? total * 2 : total), 1).setUsage(THREE.DynamicDrawUsage);
  if (casts && !sorts) index.array.set(corners, total);
  const shown = new THREE.BufferGeometry();
  for (const name in whole.attributes) shown.setAttribute(name, whole.attributes[name]);
  shown.setIndex(index);
  if (!whole.boundingSphere) whole.computeBoundingSphere();
  shown.boundingSphere = whole.boundingSphere;
  // Its buffers go with the whole one's, which are the same but for the index.
  whole.addEventListener('dispose', () => shown.dispose());
  const cut: Cut = {
    whole, shown, index, corners, boxes, boxed: 0, measured: versionOf(whole), view: -1, count: 0, casts,
    detail, upright: sorts ? null : total, sorted: 0, front: 0, back: total,
  };
  shownCuts.set(shown, cut);
  return cut;
}

/** Puts up to `triangles` more in their place in `corners`: the upright ones behind the rest,
 * which keep their order. */
function sortUpright(cut: Cut, triangles: number): void {
  const { corners, whole } = cut;
  const position = whole.attributes.position as THREE.BufferAttribute;
  const own = whole.index?.array;
  const until = Math.min(corners.length, cut.sorted + triangles * 3);
  for (let from = cut.sorted; from < until; from += 3) {
    const a = own ? own[from] : from;
    const b = own ? own[from + 1] : from + 1;
    const c = own ? own[from + 2] : from + 2;
    const x = position.getX(a);
    const y = position.getY(a);
    const z = position.getZ(a);
    const x1 = position.getX(b) - x;
    const y1 = position.getY(b) - y;
    const z1 = position.getZ(b) - z;
    const x2 = position.getX(c) - x;
    const y2 = position.getY(c) - y;
    const z2 = position.getZ(c) - z;
    const up = z1 * x2 - x1 * z2;
    const isUpright = Math.abs(up) < UPRIGHT * Math.hypot(y1 * z2 - z1 * y2, up, x1 * y2 - y1 * x2);
    const at = isUpright ? cut.back -= 3 : cut.front;
    if (!isUpright) cut.front += 3;
    corners[at] = a;
    corners[at + 1] = b;
    corners[at + 2] = c;
  }
  cut.sorted = until;
  if (until < corners.length) return;
  cut.upright = cut.front;
  if (cut.casts) cut.index.array.set(corners, corners.length);
}

/** Measures up to `triangles` more of a mesh. True once all of it is. */
function measure(cut: Cut, triangles: number): boolean {
  if (cut.upright === null) {
    sortUpright(cut, triangles);
    return false;
  }
  const { corners, boxes } = cut;
  const position = cut.whole.attributes.position as THREE.BufferAttribute;
  const total = corners.length;
  const perRun = RUN_TRIANGLES * 3;
  const until = Math.min(total, cut.boxed + triangles * 3);
  let from = cut.boxed;
  for (let at = (from / perRun) * 6; from < until; from += perRun, at += 6) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    const end = Math.min(total, from + perRun);
    for (let corner = from; corner < end; corner += 1) {
      const vertex = corners[corner];
      const x = position.getX(vertex);
      const y = position.getY(vertex);
      const z = position.getZ(vertex);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    boxes[at] = (minX + maxX) / 2;
    boxes[at + 1] = (minY + maxY) / 2;
    boxes[at + 2] = (minZ + maxZ) / 2;
    boxes[at + 3] = (maxX - minX) / 2;
    boxes[at + 4] = (maxY - minY) / 2;
    boxes[at + 5] = (maxZ - minZ) / 2;
  }
  cut.boxed = Math.min(from, total);
  return cut.boxed === total;
}

/** Casts a mesh's shadow whole, whatever of it is in view. */
function castWhole(mesh: THREE.Mesh): void {
  hooked.add(mesh);
  mesh.onBeforeShadow = (_renderer, _object, _camera, _shadowCamera, geometry) => {
    const cut = shownCuts.get(geometry);
    if (cut) geometry.setDrawRange(cut.corners.length, cut.corners.length);
  };
  mesh.onAfterShadow = (_renderer, _object, _camera, _shadowCamera, geometry) => {
    const cut = shownCuts.get(geometry);
    if (cut) geometry.setDrawRange(0, cut.count);
  };
}

function pick(cut: Cut, watch: ViewWatch, focal: number): void {
  const { corners, boxes, index, detail: { size = Infinity, uprightSize = Infinity }, upright } = cut;
  const perRun = RUN_TRIANGLES * 3;
  const reach = (size * focal) / LEAST_PIXELS;
  const uprightReach = Math.min(reach, (uprightSize * focal) / LEAST_PIXELS);
  /** The first run of nothing but upright triangles. */
  const uprightRun = Math.ceil((upright ?? corners.length) / perRun);
  const runs = boxes.length / 6;
  let count = 0;
  let from = -1;
  for (let run = 0; run <= runs; run += 1) {
    const at = run * 6;
    const far = run < uprightRun ? reach : uprightReach;
    const seen = run < runs && watch.sees(boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3], boxes[at + 4], boxes[at + 5])
      && (far === Infinity || watch.within(far, boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3], boxes[at + 4], boxes[at + 5]));
    if (seen && from < 0) from = run * perRun;
    if (seen || from < 0) continue;
    const stretch = corners.subarray(from, run * perRun);
    index.array.set(stretch, count);
    count += stretch.length;
    from = -1;
  }
  cut.count = count;
  cut.shown.setDrawRange(0, count);
  if (!count) return;
  index.clearUpdateRanges();
  index.addUpdateRange(0, count);
  index.needsUpdate = true;
}

/** The number of instances the picture draws, kept while the shadow map draws all of them. */
function castAll(mesh: THREE.InstancedMesh, given: () => number): void {
  hooked.add(mesh);
  let shown = 0;
  mesh.onBeforeShadow = () => {
    shown = mesh.count;
    mesh.count = given();
  };
  mesh.onAfterShadow = () => { mesh.count = shown; };
}

const isPerInstance = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): attribute is THREE.InstancedBufferAttribute =>
  !!(attribute as Partial<THREE.InstancedBufferAttribute>).isInstancedBufferAttribute;

function sortedOf(mesh: THREE.InstancedMesh): Sorted {
  const pairs: Sorted['pairs'] = [];
  const copyOf = (from: THREE.InstancedBufferAttribute) => {
    const to = new THREE.InstancedBufferAttribute(from.array.slice(), from.itemSize, from.normalized).setUsage(THREE.DynamicDrawUsage);
    pairs.push({ from, to });
    return to;
  };
  const matrices = copyOf(mesh.instanceMatrix);
  const colors = mesh.instanceColor && copyOf(mesh.instanceColor);
  const whole = mesh.geometry;
  let geometry = whole;
  if (Object.values(whole.attributes).some(isPerInstance)) {
    geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(whole.attributes)) geometry.setAttribute(name, isPerInstance(attribute) ? copyOf(attribute) : attribute);
    geometry.setIndex(whole.index);
    whole.addEventListener('dispose', () => geometry.dispose());
  }
  return { geometry, whole, pairs, matrices, colors, versions: -1, given: -1, view: -1, count: 0 };
}

/** Whether `sorted` is still of what `mesh` is drawn from: it may have been given longer
 * buffers, or colours, since. */
const isOf = (sorted: Sorted, mesh: THREE.InstancedMesh): boolean =>
  sorted.whole === mesh.geometry && sorted.pairs[0].from === mesh.instanceMatrix
  && (mesh.instanceColor ? sorted.pairs[1]?.from === mesh.instanceColor : !sorted.colors);

const versionsOf = ({ pairs }: Sorted): number => pairs.reduce((sum, { from }) => sum + from.version, 0);

function sortInstances(mesh: THREE.InstancedMesh, sorted: Sorted, watch: ViewWatch): void {
  const { geometry, count } = mesh;
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  const { center, radius } = geometry.boundingSphere!;
  let first = 0;
  let last = count;
  for (let index = 0; index < count; index += 1) {
    _instance.fromArray(mesh.instanceMatrix.array, index * 16);
    _center.copy(center).applyMatrix4(_instance);
    const reach = radius * _instance.getMaxScaleOnAxis();
    const place = watch.sees(_center.x, _center.y, _center.z, reach, reach, reach) ? first++ : --last;
    for (const { from, to } of sorted.pairs) {
      const { itemSize } = from;
      for (let word = 0; word < itemSize; word += 1) to.array[place * itemSize + word] = from.array[index * itemSize + word];
    }
  }
  sorted.count = first;
  sorted.given = count;
  for (const { to } of sorted.pairs) {
    to.clearUpdateRanges();
    // The rest of them are only for the shadow map.
    to.addUpdateRange(0, (mesh.castShadow ? count : first) * to.itemSize);
    if (mesh.castShadow || first) to.needsUpdate = true;
  }
}

export function createViewRuns(): ViewRuns {
  const cuts = new WeakMap<THREE.BufferGeometry, Cut>();
  /** The meshes drawn in part, and those still to be measured. */
  let meshes: THREE.Mesh[] = [];
  let unmeasured: THREE.Mesh[] = [];
  let rows: THREE.InstancedMesh[] = [];
  const sorts = new WeakMap<THREE.InstancedMesh, Sorted>();
  let framesSince = FIND_FRAMES;
  /** What this render has changed, to be put back. */
  const swapped: Array<{ mesh: THREE.Mesh; whole: THREE.BufferGeometry; layers: number }> = [];
  const swappedRows: Array<{ mesh: THREE.InstancedMesh; whole: THREE.BufferGeometry; matrices: THREE.InstancedBufferAttribute; colors: THREE.InstancedBufferAttribute | null; count: number; layers: number }> = [];

  const find = (roots: readonly THREE.Object3D[]) => {
    meshes = [];
    unmeasured = [];
    rows = [];
    const walk = (object: THREE.Object3D) => {
      const mesh = object as THREE.Mesh;
      if ((object as Partial<THREE.InstancedMesh>).isInstancedMesh) {
        if (isPlainInstanced(object as THREE.InstancedMesh)) rows.push(object as THREE.InstancedMesh);
      } else if (mesh.isMesh) {
        if (isPlain(mesh)) (isMeasured(cuts.get(mesh.geometry)) ? meshes : unmeasured).push(mesh);
      } else if (!object.visible) {
        // A group that is only kept (the cells of trees). A mesh out of view may be back.
        return;
      }
      for (const child of object.children) walk(child);
    };
    for (const root of roots) walk(root);
  };

  const after = () => {
    for (const { mesh, whole, layers } of swapped) {
      mesh.geometry = whole;
      mesh.layers.mask = layers;
    }
    swapped.length = 0;
    for (const { mesh, whole, matrices, colors, count, layers } of swappedRows) {
      mesh.geometry = whole;
      mesh.instanceMatrix = matrices;
      mesh.instanceColor = colors;
      mesh.count = count;
      mesh.layers.mask = layers;
    }
    swappedRows.length = 0;
  };

  return {
    before(roots, watch, view, bytes = PICKED_BYTES_PER_FRAME, focal = Infinity) {
      // A render that threw never came to its end.
      after();
      framesSince += 1;
      if (framesSince >= FIND_FRAMES) {
        framesSince = 0;
        find(roots);
      }
      const next = unmeasured[unmeasured.length - 1];
      if (next) {
        let cut = cuts.get(next.geometry);
        if (!cut) cuts.set(next.geometry, cut = cutOf(next.geometry, next.castShadow, (next.userData.viewDetail as ViewDetail | undefined) ?? {}));
        if (measure(cut, MEASURED_PER_FRAME)) {
          unmeasured.pop();
          meshes.push(next);
        }
      }
      let written = 0;
      /** Whether to pick again what was last picked for the view `last`. */
      const due = (last: number) => last !== view && (written < bytes || watch.outgrown(last));
      for (const mesh of meshes) {
        const cut = cuts.get(mesh.geometry);
        if (!cut || !mesh.visible || (mesh.material as THREE.MeshBasicMaterial).wireframe) continue;
        const { whole, shown } = cut;
        // Written to since it was measured: drawn whole.
        if (cut.measured !== versionOf(whole) || (mesh.castShadow && !cut.casts)) continue;
        if (mesh.castShadow && !hooked.has(mesh)) castWhole(mesh);
        if (due(cut.view)) {
          pick(cut, watch, focal);
          cut.view = view;
          written += cut.count * cut.index.array.BYTES_PER_ELEMENT;
        }
        swapped.push({ mesh, whole, layers: mesh.layers.mask });
        mesh.geometry = shown;
        // Not a draw of nothing: unless it still has a shadow to throw.
        if (!cut.count && !mesh.castShadow) mesh.layers.mask = 0;
      }
      for (const mesh of rows) {
        if (!mesh.visible || !mesh.count) continue;
        let sorted = sorts.get(mesh);
        if (!sorted || !isOf(sorted, mesh)) sorts.set(mesh, sorted = sortedOf(mesh));
        const versions = versionsOf(sorted);
        if (due(sorted.view) || sorted.given !== mesh.count || sorted.versions !== versions) {
          sortInstances(mesh, sorted, watch);
          sorted.view = view;
          sorted.versions = versions;
          written += (mesh.castShadow ? sorted.given : sorted.count) * sorted.pairs.reduce((sum, { to }) => sum + to.itemSize * 4, 0);
        }
        if (mesh.castShadow && !hooked.has(mesh)) castAll(mesh, () => (mesh.instanceMatrix === sorts.get(mesh)?.matrices ? sorts.get(mesh)!.given : mesh.count));
        // Three works it out of the instances counted, which are about to be those in view.
        if (!mesh.boundingSphere) mesh.computeBoundingSphere();
        swappedRows.push({ mesh, whole: mesh.geometry, matrices: mesh.instanceMatrix, colors: mesh.instanceColor, count: mesh.count, layers: mesh.layers.mask });
        mesh.geometry = sorted.geometry;
        mesh.instanceMatrix = sorted.matrices;
        mesh.instanceColor = sorted.colors;
        mesh.count = sorted.count;
        if (!sorted.count && !mesh.castShadow) mesh.layers.mask = 0;
      }
    },
    after,
  };
}

const IDENTITY = new THREE.Matrix4();
const _instance = new THREE.Matrix4();
const _center = new THREE.Vector3();
