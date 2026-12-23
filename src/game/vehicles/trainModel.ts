/**
 * What a train is drawn as: low-poly cars, one instanced mesh per kind, with every car shown
 * this frame one instance of it. A car is a few boxes in its kind's colours (underframe,
 * body, a stripe, a band of windows, a roof), its origin on the rail heads at its middle and
 * its length along +z.
 */
import * as THREE from 'three';
import { setInstanceCount } from '@/world/render/instanceCount';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { trainSpec, type TrainCarPlacement } from './trainTimetable';

interface CarColours {
  body: number;
  stripe: number;
  windows: number;
  roof: number;
  under: number;
}

/** By kind of line: told apart at a glance, not any operator's livery. */
const COLOURS: Record<string, CarColours> = {
  rail: { body: 0xe6e6e2, stripe: 0x2f5aa8, windows: 0x1d2329, roof: 0x8d9094, under: 0x26282b },
  subway: { body: 0x9fb3c8, stripe: 0x1f3f73, windows: 0x161b21, roof: 0x7d858d, under: 0x222427 },
  light_rail: { body: 0xd9d4c8, stripe: 0xb3343a, windows: 0x1b2026, roof: 0x8a8c8f, under: 0x26282b },
  narrow_gauge: { body: 0xdedbd2, stripe: 0x3d7a4f, windows: 0x1b2026, roof: 0x8a8c8f, under: 0x26282b },
  tram: { body: 0xc9cdd1, stripe: 0x284a7a, windows: 0x1a1f25, roof: 0x9a9da1, under: 0x2b2d30 },
};

/** Underframe and bogies, from the rail heads up. */
const UNDER_TOP = 1;
const ROOF = 0.25;
/** Cars a kind's mesh holds at first; it grows as more are shown. */
const INITIAL_CAPACITY = 48;

function box(width: number, height: number, length: number, y: number, colour: number): THREE.BufferGeometry {
  const geometry = new THREE.BoxGeometry(width, height, length).toNonIndexed();
  geometry.translate(0, y + height / 2, 0);
  const tint = new THREE.Color(colour);
  const count = geometry.getAttribute('position').count;
  const colours = new Float32Array(count * 3);
  for (let vertex = 0; vertex < count; vertex += 1) {
    colours[vertex * 3] = tint.r;
    colours[vertex * 3 + 1] = tint.g;
    colours[vertex * 3 + 2] = tint.b;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.deleteAttribute('uv');
  return geometry;
}

/** One car of `kind`, its origin on the rail heads at its middle, its length along +z. */
export function createTrainCarGeometry(kind: string): THREE.BufferGeometry {
  const spec = trainSpec(kind);
  const colours = COLOURS[kind] ?? COLOURS.rail;
  const { width, height, carLength: length } = spec;
  const bodyHeight = height - UNDER_TOP - ROOF;
  const windowBottom = UNDER_TOP + bodyHeight * 0.42;
  const windowHeight = bodyHeight * 0.38;
  // A hair proud of the body, so the band and the stripe are drawn over it, not into it.
  const proud = 0.03;
  const parts = [
    // Bogies and underframe, set in from the sides and the ends.
    box(width * 0.78, UNDER_TOP - 0.1, length * 0.92, 0.1, colours.under),
    box(width, bodyHeight, length, UNDER_TOP, colours.body),
    box(width + proud, 0.28, length * 0.97, windowBottom - 0.45, colours.stripe),
    box(width + proud, windowHeight, length * 0.9, windowBottom, colours.windows),
    box(width * 0.9, ROOF, length * 0.96, height - ROOF, colours.roof),
  ];
  const merged = mergeGeometries(parts)!;
  parts.forEach((part) => part.dispose());
  merged.computeVertexNormals();
  return merged;
}

/** Twin lamp lenses on the front of a lead car or the back of a tail car, in car space. */
function createTrainLampPairGeometry(kind: string, end: 'front' | 'rear'): THREE.BufferGeometry {
  const spec = trainSpec(kind);
  const halfX = spec.width * (end === 'front' ? 0.3 : 0.32);
  const y = UNDER_TOP + (end === 'front' ? 0.38 : 0.42);
  const z = (end === 'front' ? 1 : -1) * (spec.carLength * 0.5 + 0.025);
  const w = end === 'front' ? 0.28 : 0.24;
  const h = end === 'front' ? 0.18 : 0.16;
  const left = new THREE.BoxGeometry(w, h, 0.05).translate(halfX, y, z);
  const right = new THREE.BoxGeometry(w, h, 0.05).translate(-halfX, y, z);
  left.deleteAttribute('uv');
  right.deleteAttribute('uv');
  const merged = mergeGeometries([left, right])!;
  left.dispose();
  right.dispose();
  return merged;
}

export interface TrainFleet {
  group: THREE.Group;
  /** Shows exactly these cars, with lit headlights on lead cars and red tail lamps on rear cars. */
  update(cars: readonly TrainCarPlacement[]): void;
  dispose(): void;
}

export function createTrainFleet(initialCapacity = INITIAL_CAPACITY): TrainFleet {
  const group = new THREE.Group();
  group.name = 'trains';
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
  // Their own in the shadow pass. three's one depth material draws whatever else moves too, and
  // swapping it between instanced and not has three look its program up again, three times a
  // frame with a train between two others.
  const depthMaterial = new THREE.MeshDepthMaterial();
  const headlightMaterial = new THREE.MeshStandardMaterial({
    color: 0xfff2d6,
    emissive: 0xffdfaa,
    emissiveIntensity: 1.35,
    toneMapped: false,
  });
  const taillightMaterial = new THREE.MeshStandardMaterial({
    color: 0x7a1512,
    emissive: 0xff2a18,
    emissiveIntensity: 0.9,
    toneMapped: false,
  });
  const meshes = new Map<string, THREE.InstancedMesh>();
  const headMeshes = new Map<string, THREE.InstancedMesh>();
  const tailMeshes = new Map<string, THREE.InstancedMesh>();
  const geometries = new Map<string, THREE.BufferGeometry>();
  const headGeometries = new Map<string, THREE.BufferGeometry>();
  const tailGeometries = new Map<string, THREE.BufferGeometry>();

  const ensureInstanced = (
    pool: Map<string, THREE.InstancedMesh>,
    geoPool: Map<string, THREE.BufferGeometry>,
    kind: string,
    needed: number,
    name: string,
    mat: THREE.Material,
    buildGeo: (k: string) => THREE.BufferGeometry,
    castShadow: boolean,
    minCap: number,
  ): THREE.InstancedMesh => {
    const existing = pool.get(kind);
    if (existing && existing.instanceMatrix.count >= needed) return existing;
    let geometry = geoPool.get(kind);
    if (!geometry) {
      geometry = buildGeo(kind);
      geoPool.set(kind, geometry);
    }
    const capacity = Math.max(minCap, existing ? existing.instanceMatrix.count * 2 : 0, needed);
    const mesh = new THREE.InstancedMesh(geometry, mat, capacity);
    mesh.name = name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = castShadow;
    mesh.customDepthMaterial = depthMaterial;
    // Its instances move every frame over a run kilometres long: the bounds three keeps for
    // culling would be stale or the whole run's.
    mesh.frustumCulled = false;
    setInstanceCount(mesh, 0);
    if (existing) {
      group.remove(existing);
      existing.dispose();
    }
    group.add(mesh);
    pool.set(kind, mesh);
    return mesh;
  };

  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const scale = new THREE.Vector3(1, 1, 1);
  const byKind = new Map<string, TrainCarPlacement[]>();

  return {
    group,
    update(cars) {
      byKind.forEach((list) => { list.length = 0; });
      for (const car of cars) {
        let list = byKind.get(car.kind);
        if (!list) {
          list = [];
          byKind.set(car.kind, list);
        }
        list.push(car);
      }
      for (const [kind, list] of byKind) {
        if (!list.length) {
          const mesh = meshes.get(kind);
          if (mesh) setInstanceCount(mesh, 0);
          const headMesh = headMeshes.get(kind);
          if (headMesh) setInstanceCount(headMesh, 0);
          const tailMesh = tailMeshes.get(kind);
          if (tailMesh) setInstanceCount(tailMesh, 0);
          continue;
        }
        const spec = trainSpec(kind);
        const lastCarIndex = spec.cars - 1;
        let headNeeded = 0;
        let tailNeeded = 0;
        for (const car of list) {
          if (car.car === 0) headNeeded += 1;
          if (car.car === lastCarIndex) tailNeeded += 1;
        }
        const mesh = ensureInstanced(meshes, geometries, kind, list.length, `trains:${kind}`, material, createTrainCarGeometry, true, initialCapacity);
        const headMesh = headNeeded > 0
          ? ensureInstanced(headMeshes, headGeometries, kind, headNeeded, `trains:${kind}:headlights`, headlightMaterial, (k) => createTrainLampPairGeometry(k, 'front'), false, 16)
          : headMeshes.get(kind) ?? null;
        const tailMesh = tailNeeded > 0
          ? ensureInstanced(tailMeshes, tailGeometries, kind, tailNeeded, `trains:${kind}:taillights`, taillightMaterial, (k) => createTrainLampPairGeometry(k, 'rear'), false, 16)
          : tailMeshes.get(kind) ?? null;

        let headAt = 0;
        let tailAt = 0;
        list.forEach((car, index) => {
          // Turned to its heading, then tipped about its own width: nose up on a climb.
          euler.set(-car.pitch, car.yaw, 0, 'YXZ');
          rotation.setFromEuler(euler);
          matrix.compose(position.set(car.x, car.y, car.z), rotation, scale);
          mesh.setMatrixAt(index, matrix);
          if (headMesh && car.car === 0) {
            headMesh.setMatrixAt(headAt, matrix);
            headAt += 1;
          }
          if (tailMesh && car.car === lastCarIndex) {
            tailMesh.setMatrixAt(tailAt, matrix);
            tailAt += 1;
          }
        });
        setInstanceCount(mesh, list.length);
        mesh.instanceMatrix.needsUpdate = true;
        if (headMesh) {
          setInstanceCount(headMesh, headAt);
          if (headAt > 0) headMesh.instanceMatrix.needsUpdate = true;
        }
        if (tailMesh) {
          setInstanceCount(tailMesh, tailAt);
          if (tailAt > 0) tailMesh.instanceMatrix.needsUpdate = true;
        }
      }
    },
    dispose() {
      for (const pool of [meshes, headMeshes, tailMeshes]) {
        for (const mesh of pool.values()) {
          group.remove(mesh);
          mesh.dispose();
        }
        pool.clear();
      }
      for (const geoPool of [geometries, headGeometries, tailGeometries]) {
        for (const geometry of geoPool.values()) geometry.dispose();
        geoPool.clear();
      }
      material.dispose();
      depthMaterial.dispose();
      headlightMaterial.dispose();
      taillightMaterial.dispose();
    },
  };
}
