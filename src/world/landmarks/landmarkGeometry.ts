/**
 * Pure geometry, coordinate conversion, color decoding, footprint extraction and overlap
 * suppression for Mapbox 3D Buildings (landmarks) GLB tiles.
 *
 * Mapbox's `mapbox.mapbox-3dbuildings-v1-meshopt` tiles publish z14 glTF binaries in
 * Z-up tile space: X in [0..8192) west-to-east, Y in [0..8192) north-to-south, Z in
 * meters up. Each building node carries a 4x4 transform into that tile space, and sibling
 * footprint nodes tagged with `extras["mapbox:footprint:id"]` carry planar triangle meshes
 * outlining the building on the ground.
 *
 * Everything here is pure Three.js / math with no DOM or WebGL dependency so it can be
 * unit-tested directly under Vitest.
 */
import * as THREE from 'three';
import {
  lngLatToLocal,
  pointInRing,
  ringBounds,
  ringCentroid,
  segmentsCross,
} from '@/world/geo';
import { footprintGround, type TerrainClearance, type TerrainIndex } from '@/world/terrain/terrain';
import type { ChunkKey, LngLat, LocalPoint, WorldBuilding } from '@/world/types';
import { landmarkColliderBlocks, type LandmarkColliderBlock } from './landmarkColliders';

export const LANDMARK_TILE_ZOOM = 14;
export const LANDMARK_TILE_EXTENT = 8192;

const RAD_TO_DEG = 180 / Math.PI;

export interface LandmarkRecord {
  /** Stable identifier: `${tileKey}:${landmarkId}`. */
  id: string;
  tileKey: string;
  /** Building anchor in local world meters (from the node's tile-space translation). */
  anchor: LocalPoint;
  /** Planar footprint rings in local world meters (outer + any holes/parts). */
  footprints: LocalPoint[][];
  /** Lowest and highest local Y (meters) of the transformed mesh before terrain snapping. */
  minY: number;
  maxY: number;
  /** Ready-to-mount Three.js group with vertices baked into local world meters at base Y=0. */
  group: THREE.Group;
  /** The boxes the landmark collides as, from its own roof heights (landmarkColliders.ts).
   * Empty when its geometry has no roof to sample; the footprint stands in then. */
  colliderBlocks: LandmarkColliderBlock[];
}

/** Converts a point `(tx, ty)` in `[0..8192]` within Web Mercator tile `tile` to WGS84. */
export function tileExtentToLngLat(tile: ChunkKey, tx: number, ty: number): LngLat {
  const scale = 2 ** tile.z;
  const u = tx / LANDMARK_TILE_EXTENT;
  const v = ty / LANDMARK_TILE_EXTENT;
  const lng = ((tile.x + u) / scale) * 360 - 180;
  const n = Math.PI * (1 - (2 * (tile.y + v)) / scale);
  const lat = Math.atan(Math.sinh(n)) * RAD_TO_DEG;
  return { lng, lat };
}

/** Converts a point `(tx, ty)` in `[0..8192]` within `tile` to local world meters around `origin`. */
export function tileExtentToLocal(
  tile: ChunkKey,
  tx: number,
  ty: number,
  origin: LngLat,
): LocalPoint {
  return lngLatToLocal(origin, tileExtentToLngLat(tile, tx, ty));
}

/**
 * Unpacks Mapbox's `_FEATURE_ID_RGBA4444` attribute into a linear-RGB Float32Array suitable
 * for Three.js `BufferGeometry.setAttribute('color', ...)`. Each vertex holds one 32-bit word
 * whose lower 16 bits are RGBA4444 color and upper 16 bits the part id.
 *
 * The meshopt tiles store that word as a FLOAT accessor whose value is the integer, not as
 * its bit pattern, so it is read by value the way Mapbox GL JS does (`setFeatureData`).
 * Reinterpreting the float's bits only happens to agree while the word sits in
 * [2^23, 2^24), part ids 128 to 255 (Stockholm's tiles use 145 to 150); any id below
 * that would turn the colors into noise.
 */
export function decodeFeatureIdRgba4444(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): Float32Array {
  const count = attribute.count;
  const out = new Float32Array(count * 3);
  const scratch = new THREE.Color();

  for (let i = 0; i < count; i += 1) {
    const packed = (Math.round(attribute.getX(i)) >>> 0) & 0xffff;
    const r = ((packed >> 12) & 0xf) * 17 / 255;
    const g = ((packed >> 8) & 0xf) * 17 / 255;
    const b = ((packed >> 4) & 0xf) * 17 / 255;
    scratch.setRGB(r, g, b, THREE.SRGBColorSpace);
    out[i * 3] = scratch.r;
    out[i * 3 + 1] = scratch.g;
    out[i * 3 + 2] = scratch.b;
  }

  return out;
}

/** How far a window's colour goes toward grey. */
const GLASS_GREYING = 0.75;

/**
 * Greys the window vertices of decoded `colors`, in place. Mapbox paints most glass #5588AA
 * and lights it with a grey studio; here it is metal under a blue sky, blue times blue, and
 * every landmark's windows were a pure poster blue. The sky is what colours glass.
 */
function greyGlass(colors: Float32Array, parts: Uint8Array): void {
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] !== LANDMARK_PART.window) continue;
    const at = i * 3;
    const grey = 0.2126 * colors[at] + 0.7152 * colors[at + 1] + 0.0722 * colors[at + 2];
    for (let c = at; c < at + 3; c += 1) colors[c] += (grey - colors[c]) * GLASS_GREYING;
  }
}

/** Mapbox's model part ids (`PartIndices` in GL JS): the low four bits of the feature
 * word's upper half. Ids past the last part read as 0, as its shader does. */
const LANDMARK_PART = {
  none: 0,
  wall: 1,
  door: 2,
  roof: 3,
  window: 4,
  lamp: 5,
  logo: 6,
} as const;
const LANDMARK_PART_COUNT = 7;

/** Per-vertex part ids from `_FEATURE_ID_RGBA4444`, read by value like the colour. */
export function decodeFeaturePartIds(
  attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
): Uint8Array {
  const out = new Uint8Array(attribute.count);
  for (let i = 0; i < attribute.count; i += 1) {
    const part = ((Math.round(attribute.getX(i)) >>> 0) >>> 16) & 0xf;
    out[i] = part < LANDMARK_PART_COUNT ? part : 0;
  }
  return out;
}

/** Material slots a landmark mesh is split into. */
export const LANDMARK_SLOT = { base: 0, window: 1 } as const;
type LandmarkSlot = (typeof LANDMARK_SLOT)[keyof typeof LANDMARK_SLOT];

function slotForPart(part: number): LandmarkSlot {
  return part === LANDMARK_PART.window ? LANDMARK_SLOT.window : LANDMARK_SLOT.base;
}

/**
 * Reorders a mesh's triangles so each material slot's are contiguous and adds a draw
 * group per slot present, so one mesh draws its windows with their own material and
 * everything else with the base one. A triangle goes by its first
 * vertex's part: Mapbox's parts never share a vertex across a triangle's corners.
 * Returns the slots present, in group order; a single slot adds no groups.
 */
export function groupTrianglesByPart(
  geometry: THREE.BufferGeometry,
  parts: Uint8Array,
): LandmarkSlot[] {
  const position = geometry.getAttribute('position');
  if (!position) return [LANDMARK_SLOT.base];
  const index = geometry.getIndex();
  const source = index
    ? index.array
    : Uint32Array.from({ length: position.count }, (_, i) => i);
  const triangles = Math.floor(source.length / 3);
  const counts = [0, 0];
  for (let t = 0; t < triangles; t += 1) counts[slotForPart(parts[source[t * 3]])] += 1;
  const present = ([LANDMARK_SLOT.base, LANDMARK_SLOT.window] as LandmarkSlot[])
    .filter((slot) => counts[slot] > 0);
  if (present.length <= 1) return present.length === 1 ? present : [LANDMARK_SLOT.base];

  const out = position.count > 65535 ? new Uint32Array(triangles * 3) : new Uint16Array(triangles * 3);
  const start = [0, 0];
  let offset = 0;
  for (const slot of present) {
    start[slot] = offset;
    offset += counts[slot] * 3;
  }
  const cursor = [...start];
  for (let t = 0; t < triangles; t += 1) {
    const slot = slotForPart(parts[source[t * 3]]);
    const at = cursor[slot];
    out[at] = source[t * 3];
    out[at + 1] = source[t * 3 + 1];
    out[at + 2] = source[t * 3 + 2];
    cursor[slot] = at + 3;
  }
  geometry.setIndex(new THREE.BufferAttribute(out, 1));
  geometry.clearGroups();
  present.forEach((slot, materialIndex) => {
    geometry.addGroup(start[slot], counts[slot] * 3, materialIndex);
  });
  return present;
}

/**
 * Flips triangle winding of a BufferGeometry in-place. Used when the combined transform
 * from glTF mesh space to Three.js world space has a negative determinant (mirroring),
 * which would otherwise invert front/back face culling.
 */
function flipTriangleWinding(geometry: THREE.BufferGeometry): void {
  const index = geometry.getIndex();
  if (index) {
    const arr = index.array;
    for (let i = 0; i + 2 < arr.length; i += 3) {
      const tmp = arr[i + 1];
      (arr as Uint16Array | Uint32Array)[i + 1] = arr[i + 2];
      (arr as Uint16Array | Uint32Array)[i + 2] = tmp;
    }
    index.needsUpdate = true;
    return;
  }
  // Non-indexed: swap vertices i+1 and i+2 across every attribute.
  const position = geometry.getAttribute('position');
  if (!position) return;
  for (const attr of Object.values(geometry.attributes)) {
    const itemSize = attr.itemSize;
    for (let i = 0; i + 2 < attr.count; i += 3) {
      for (let c = 0; c < itemSize; c += 1) {
        const a = attr.getComponent(i + 1, c);
        const b = attr.getComponent(i + 2, c);
        attr.setComponent(i + 1, c, b);
        attr.setComponent(i + 2, c, a);
      }
    }
    attr.needsUpdate = true;
  }
}

export interface TransformedGeometryStats {
  minY: number;
  maxY: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  decodedVertexColors: boolean;
}

/**
 * Bakes a landmark mesh's geometry from glTF mesh-local space through `tileMatrix` (into
 * Mapbox Z-up tile space) directly into Terminal Velocity's local meter frame around
 * `origin` (+x east, +y up, +z south). Also decodes `_feature_id_rgba4444` into vertex
 * colors when present and fixes triangle winding if the linear map reflects handedness.
 */
export function transformLandmarkGeometry(
  geometry: THREE.BufferGeometry,
  tileMatrix: THREE.Matrix4,
  tile: ChunkKey,
  origin: LngLat,
): TransformedGeometryStats {
  const position = geometry.getAttribute('position');
  if (!position || position.count === 0) {
    return {
      minY: 0, maxY: 0, minX: 0, maxX: 0, minZ: 0, maxZ: 0,
      decodedVertexColors: false,
    };
  }

  // Linearize meters-per-tile-unit at tile center for the normal matrix and handedness check.
  const nw = tileExtentToLocal(tile, 0, 0, origin);
  const se = tileExtentToLocal(tile, LANDMARK_TILE_EXTENT, LANDMARK_TILE_EXTENT, origin);
  const dxDtx = (se.x - nw.x) / LANDMARK_TILE_EXTENT;
  const dzDty = (se.z - nw.z) / LANDMARK_TILE_EXTENT;

  const m = tileMatrix.elements;
  // Combined 3x3 linear Jacobian from mesh-local (vx, vy, vz) -> world (wx, wy, wz):
  //   wx = dxDtx * (m0*vx + m4*vy + m8*vz)
  //   wy =         (m2*vx + m6*vy + m10*vz)
  //   wz = dzDty * (m1*vx + m5*vy + m9*vz)
  const jacobian = new THREE.Matrix3().set(
    dxDtx * m[0], dxDtx * m[4], dxDtx * m[8],
    m[2],         m[6],         m[10],
    dzDty * m[1], dzDty * m[5], dzDty * m[9],
  );
  const det = jacobian.determinant();
  const normalMatrix = new THREE.Matrix3();
  const hasInvertibleJacobian = Math.abs(det) > 1e-12;
  if (hasInvertibleJacobian) {
    normalMatrix.copy(jacobian).invert().transpose();
  }

  const outPositions = new Float32Array(position.count * 3);
  const v = new THREE.Vector3();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (let i = 0; i < position.count; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(tileMatrix);
    const local = tileExtentToLocal(tile, v.x, v.y, origin);
    const wx = local.x;
    const wy = v.z;
    const wz = local.z;
    outPositions[i * 3] = wx;
    outPositions[i * 3 + 1] = wy;
    outPositions[i * 3 + 2] = wz;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(outPositions, 3));

  const normal = geometry.getAttribute('normal');
  if (normal && normal.count === position.count && hasInvertibleJacobian) {
    const outNormals = new Float32Array(normal.count * 3);
    const n = new THREE.Vector3();
    for (let i = 0; i < normal.count; i += 1) {
      n.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      outNormals[i * 3] = n.x;
      outNormals[i * 3 + 1] = n.y;
      outNormals[i * 3 + 2] = n.z;
    }
    geometry.setAttribute('normal', new THREE.BufferAttribute(outNormals, 3));
  }

  if (det < 0) {
    flipTriangleWinding(geometry);
  }

  let decodedVertexColors = false;
  const featureIdAttr = geometry.getAttribute('_feature_id_rgba4444');
  if (featureIdAttr && !geometry.getAttribute('color')) {
    const colors = decodeFeatureIdRgba4444(featureIdAttr);
    // Textured landmarks can carry _feature_id_rgba4444 with 0x0000 in the lower
    // 16 bits (part ID only, no per-vertex color); enabling vertexColors then
    // multiplies the texture by (0, 0, 0) and turns the building black.
    let hasNonBlackColor = false;
    for (let i = 0; i < colors.length; i += 1) {
      if (colors[i] > 0) {
        hasNonBlackColor = true;
        break;
      }
    }
    if (hasNonBlackColor) {
      greyGlass(colors, decodeFeaturePartIds(featureIdAttr));
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      decodedVertexColors = true;
    }
  }

  if (!normal) {
    geometry.computeVertexNormals();
  }
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  return { minX, maxX, minY, maxY, minZ, maxZ, decodedVertexColors };
}

/**
 * Extracts closed 2D boundary rings (in XZ) from a planar triangulated footprint mesh.
 * Internal shared edges appear once in each direction (a->b and b->a) and cancel out;
 * the surviving directed edges form the outer boundary and any holes.
 */
export function extractBoundaryRings(geometry: THREE.BufferGeometry): LocalPoint[][] {
  const position = geometry.getAttribute('position');
  if (!position || position.count < 3) return [];

  // Quantize to 1 cm so vertices duplicated across triangles merge cleanly.
  const keyOf = (x: number, z: number) => `${Math.round(x * 100)},${Math.round(z * 100)}`;
  const pointByKey = new Map<string, LocalPoint>();
  const vertKeys: string[] = new Array(position.count);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const k = keyOf(x, z);
    vertKeys[i] = k;
    if (!pointByKey.has(k)) pointByKey.set(k, { x, z });
  }

  const directedCount = new Map<string, number>();
  const addEdge = (a: string, b: string) => {
    if (a === b) return;
    const edgeKey = `${a}|${b}`;
    directedCount.set(edgeKey, (directedCount.get(edgeKey) ?? 0) + 1);
  };

  const index = geometry.getIndex();
  const triCount = index ? Math.floor(index.count / 3) : Math.floor(position.count / 3);
  for (let t = 0; t < triCount; t += 1) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    const k0 = vertKeys[i0];
    const k1 = vertKeys[i1];
    const k2 = vertKeys[i2];
    addEdge(k0, k1);
    addEdge(k1, k2);
    addEdge(k2, k0);
  }

  // Keep only directed edges whose reverse is absent (boundary edges).
  const outgoing = new Map<string, string[]>();
  for (const [edgeKey, count] of directedCount) {
    const sep = edgeKey.indexOf('|');
    const a = edgeKey.slice(0, sep);
    const b = edgeKey.slice(sep + 1);
    const revCount = directedCount.get(`${b}|${a}`) ?? 0;
    if (count > revCount) {
      let list = outgoing.get(a);
      if (!list) {
        list = [];
        outgoing.set(a, list);
      }
      for (let c = 0; c < count - revCount; c += 1) list.push(b);
    }
  }

  const rings: LocalPoint[][] = [];
  for (const start of outgoing.keys()) {
    while ((outgoing.get(start)?.length ?? 0) > 0) {
      const ring: LocalPoint[] = [];
      let current = start;
      let guard = 0;
      const maxSteps = directedCount.size + 1;
      while (guard < maxSteps) {
        guard += 1;
        const nextList = outgoing.get(current);
        if (!nextList || nextList.length === 0) break;
        const next = nextList.pop()!;
        const pt = pointByKey.get(current);
        if (pt) ring.push(pt);
        current = next;
        if (current === start) break;
      }
      if (ring.length >= 3) rings.push(ring);
    }
  }

  return rings;
}

function getFootprintId(node: THREE.Object3D): string | null {
  const id = node.userData?.['mapbox:footprint:id'];
  return typeof id === 'string' && id.length > 0 ? id : null;
}

function getBuildingId(node: THREE.Object3D): string | null {
  const id = node.userData?.id;
  if (typeof id === 'string' && id.length > 0) return id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return null;
}

function isFootprintNode(node: THREE.Object3D): boolean {
  return getFootprintId(node) !== null;
}

function configureLandmarkMaterial(
  material: THREE.Material,
  useVertexColors: boolean,
): THREE.Material {
  const next = material.clone();
  if (next instanceof THREE.MeshStandardMaterial) {
    next.side = THREE.FrontSide;
    if (useVertexColors) {
      // Mapbox's model shader takes the albedo wholly from the feature color when a mesh
      // has one and ignores the glTF base color, roughness and metalness, which these
      // tiles leave as placeholders (Hötorgsskraporna's facade is base color black with
      // the default metalness of 1). Multiplying the two, as Three.js does, painted it
      // black. Metalness goes to 0 rather than Mapbox's 1 for windows: its shader adds a
      // constant ambient reflection, and with no environment map here a metal is black.
      next.vertexColors = true;
      next.color.setRGB(1, 1, 1);
      next.metalness = 0;
      next.roughness = 1;
    }
    return next;
  }
  if (useVertexColors && 'vertexColors' in next) {
    (next as THREE.MeshLambertMaterial).vertexColors = true;
    if ('color' in next && next.color instanceof THREE.Color) next.color.setRGB(1, 1, 1);
  }
  return next;
}

/** How rough a landmark's glass reads. Mapbox styles windows' roughness per map style;
 * smooth enough here to show the sky and the sun's highlight, rough enough that the
 * coarse environment map's blur reads as haze on the glass rather than as a smear. */
export const LANDMARK_WINDOW_ROUGHNESS = 0.25;

/** How much of a window is mirror. All of it, as Mapbox has it, showed nothing but the sky,
 * whose zenith here has no red in it at all: a hall glazed from ground to roof was one
 * sheet of royal blue. The rest is lit like a wall, in the glass's own grey. */
const LANDMARK_WINDOW_METALNESS = 0.45;

/**
 * The materials for a feature-coloured mesh's slots. Windows are half metal, tinted by their feature colour and reflecting the scene's sky environment
 * (skyEnvironment.ts). Mapbox's lamp parts and door lights are not drawn: the game's
 * own street lighting is what lights the city at night.
 */
function slotMaterials(base: THREE.Material, slots: readonly LandmarkSlot[]): THREE.Material[] {
  return slots.map((slot) => {
    if (slot === LANDMARK_SLOT.base || !(base instanceof THREE.MeshStandardMaterial)) return base;
    const next = base.clone();
    next.metalness = LANDMARK_WINDOW_METALNESS;
    next.roughness = LANDMARK_WINDOW_ROUGHNESS;
    return next;
  });
}

/**
 * Walks a loaded Mapbox landmark glTF scene, extracts footprints and transforms every
 * visible building into its own `LandmarkRecord` ready to snap to terrain and mount.
 */
export function parseLandmarkScene(
  scene: THREE.Object3D,
  tile: ChunkKey,
  origin: LngLat,
): LandmarkRecord[] {
  scene.updateMatrixWorld(true);
  const tileKey = `${tile.z}/${tile.x}/${tile.y}`;
  const footprintsById = new Map<string, LocalPoint[][]>();

  // Pass 1: extract footprint rings from any node tagged with mapbox:footprint:id.
  scene.traverse((node) => {
    const fpId = getFootprintId(node);
    if (!fpId) return;
    node.traverse((child) => {
      if (!(child instanceof THREE.Mesh) || !(child.geometry instanceof THREE.BufferGeometry)) return;
      const cloned = child.geometry.clone();
      transformLandmarkGeometry(cloned, child.matrixWorld, tile, origin);
      const rings = extractBoundaryRings(cloned);
      cloned.dispose();
      if (rings.length === 0) return;
      let list = footprintsById.get(fpId);
      if (!list) {
        list = [];
        footprintsById.set(fpId, list);
      }
      list.push(...rings);
    });
  });

  // Pass 2: build one LandmarkRecord per non-footprint root child of the glTF scene.
  const roots = scene.children.length > 0 ? scene.children : [scene];
  const records: LandmarkRecord[] = [];
  let anonymousIndex = 0;

  for (const root of roots) {
    if (isFootprintNode(root)) continue;
    const meshes: THREE.Mesh[] = [];
    const visit = (node: THREE.Object3D) => {
      if (isFootprintNode(node)) return;
      if (node instanceof THREE.Mesh && node.geometry instanceof THREE.BufferGeometry) {
        meshes.push(node);
      }
      for (const child of node.children) visit(child);
    };
    visit(root);
    if (meshes.length === 0) continue;

    const landmarkId = (getBuildingId(root) ?? root.name) || `landmark-${anonymousIndex++}`;
    const group = new THREE.Group();
    group.name = `mapbox-landmark:${landmarkId}`;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;

    for (const srcMesh of meshes) {
      const geometry = srcMesh.geometry.clone();
      const stats = transformLandmarkGeometry(geometry, srcMesh.matrixWorld, tile, origin);
      if (stats.minX < minX) minX = stats.minX;
      if (stats.maxX > maxX) maxX = stats.maxX;
      if (stats.minY < minY) minY = stats.minY;
      if (stats.maxY > maxY) maxY = stats.maxY;
      if (stats.minZ < minZ) minZ = stats.minZ;
      if (stats.maxZ > maxZ) maxZ = stats.maxZ;

      const srcMat = srcMesh.material;
      let material: THREE.Material | THREE.Material[] = Array.isArray(srcMat)
        ? srcMat.map((m) => configureLandmarkMaterial(m, stats.decodedVertexColors))
        : configureLandmarkMaterial(srcMat, stats.decodedVertexColors);
      const featureAttr = geometry.getAttribute('_feature_id_rgba4444');
      if (stats.decodedVertexColors && featureAttr && !Array.isArray(material)) {
        const slots = groupTrianglesByPart(geometry, decodeFeaturePartIds(featureAttr));
        // One slot adds no draw groups, and three draws nothing of a material array
        // without them: a mesh that is all windows takes the window material alone.
        if (slots.length > 1) material = slotMaterials(material, slots);
        else if (slots[0] !== LANDMARK_SLOT.base) material = slotMaterials(material, slots)[0];
      }

      const mesh = new THREE.Mesh(geometry, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    if (!Number.isFinite(minX)) continue;

    // Anchor from root's tile-space matrix translation (matches Mapbox's anchor convention),
    // falling back to XZ center if the root had no translation.
    const m = root.matrixWorld.elements;
    const hasTranslation = Math.abs(m[12]) > 1e-6 || Math.abs(m[13]) > 1e-6;
    const anchor = hasTranslation
      ? tileExtentToLocal(tile, m[12], m[13], origin)
      : { x: (minX + maxX) * 0.5, z: (minZ + maxZ) * 0.5 };

    const footprints = footprintsById.get(landmarkId) ?? [
      [
        { x: minX, z: minZ },
        { x: maxX, z: minZ },
        { x: maxX, z: maxZ },
        { x: minX, z: maxZ },
      ],
    ];

    const geometries: THREE.BufferGeometry[] = [];
    for (const child of group.children) {
      if (child instanceof THREE.Mesh) geometries.push(child.geometry);
    }
    const colliderBlocks = landmarkColliderBlocks(geometries, footprints[0] ?? null);

    records.push({
      id: `${tileKey}:${landmarkId}`,
      tileKey,
      anchor,
      footprints,
      minY,
      maxY,
      group,
      colliderBlocks,
    });
  }

  return records;
}

/** True when two simple 2D rings in XZ overlap (either contains a vertex/centroid of the
 * other, or any pair of their edges crosses). */
function ringsOverlap(a: readonly LocalPoint[], b: readonly LocalPoint[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  const ba = ringBounds(a);
  const bb = ringBounds(b);
  if (ba.maxX < bb.minX || bb.maxX < ba.minX || ba.maxZ < bb.minZ || bb.maxZ < ba.minZ) {
    return false;
  }
  const aRing = a as LocalPoint[];
  const bRing = b as LocalPoint[];
  if (pointInRing(ringCentroid(aRing), bRing) || pointInRing(ringCentroid(bRing), aRing)) {
    return true;
  }
  for (const pt of aRing) if (pointInRing(pt, bRing)) return true;
  for (const pt of bRing) if (pointInRing(pt, aRing)) return true;
  for (let i = 0; i < aRing.length; i += 1) {
    const a1 = aRing[i];
    const a2 = aRing[(i + 1) % aRing.length];
    for (let j = 0; j < bRing.length; j += 1) {
      const b1 = bRing[j];
      const b2 = bRing[(j + 1) % bRing.length];
      if (segmentsCross(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/**
 * Returns the IDs of all OSM `WorldBuilding`s whose outer footprint overlaps any loaded
 * Mapbox landmark footprint. Used to suppress procedural buildings visually and in physics
 * where a detailed landmark stands in their place.
 */
export function findSuppressedBuildingIds(
  buildings: readonly WorldBuilding[],
  landmarkFootprints: readonly LocalPoint[][],
): Set<string> {
  const suppressed = new Set<string>();
  if (buildings.length === 0 || landmarkFootprints.length === 0) return suppressed;

  const fpWithBounds = landmarkFootprints
    .filter((ring) => ring.length >= 3)
    .map((ring) => ({ ring, bounds: ringBounds(ring) }));
  if (fpWithBounds.length === 0) return suppressed;

  for (const building of buildings) {
    const outer = building.rings[0];
    if (!outer || outer.length < 3) continue;
    const bBounds = ringBounds(outer);
    for (const fp of fpWithBounds) {
      if (
        bBounds.maxX < fp.bounds.minX
        || fp.bounds.maxX < bBounds.minX
        || bBounds.maxZ < fp.bounds.minZ
        || fp.bounds.maxZ < bBounds.minZ
      ) {
        continue;
      }
      if (ringsOverlap(outer, fp.ring)) {
        suppressed.add(building.id);
        break;
      }
    }
  }

  return suppressed;
}

/**
 * Turns loaded landmarks into synthetic `WorldBuilding` records so `buildingLayer`
 * generates solid colliders for them: one per collider block, its top where the model's
 * roof is over the landmark's terrain-snapped base (`group.position.y`), measured from the
 * ground the collider itself stands on, since that is where `buildingColliderDescriptor`
 * starts it. A landmark without blocks falls back to its footprint at its full height.
 */
export function landmarkColliderBuildings(
  landmarks: readonly (Pick<LandmarkRecord, 'id' | 'footprints' | 'minY' | 'maxY' | 'colliderBlocks'>
    & { group: { position: { y: number } } })[],
  terrain: readonly TerrainClearance[] | TerrainIndex | null = null,
): WorldBuilding[] {
  const result: WorldBuilding[] = [];
  for (const landmark of landmarks) {
    if (landmark.colliderBlocks.length > 0) {
      const base = landmark.group.position.y;
      landmark.colliderBlocks.forEach((block, i) => {
        const ground = terrain ? footprintGround(block.ring, ringCentroid(block.ring), terrain).base : 0;
        result.push({
          id: `mapbox-landmark:${landmark.id}:b${i}`,
          height: Math.max(0.5, base + block.top - ground),
          rings: [block.ring],
          properties: { landmark: true },
        });
      });
      continue;
    }
    const height = Math.max(1, landmark.maxY - Math.min(0, landmark.minY));
    for (let i = 0; i < landmark.footprints.length; i += 1) {
      const ring = landmark.footprints[i];
      if (ring.length < 3) continue;
      result.push({
        id: `mapbox-landmark:${landmark.id}:${i}`,
        height,
        rings: [ring],
        properties: { landmark: true },
      });
    }
  }
  return result;
}
