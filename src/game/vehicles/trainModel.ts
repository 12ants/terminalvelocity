/**
 * What a train is drawn as: low-poly cars, one instanced mesh per kind, with every car shown
 * this frame one instance of it. A car is a few boxes in its kind's colours (underframe,
 * body, a stripe, a band of windows, a roof), its origin on the rail heads at its middle and
 * its length along +z.
 */
import * as THREE from 'three';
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

export interface TrainFleet {
  group: THREE.Group;
  /** Shows exactly these cars. */
  update(cars: readonly TrainCarPlacement[]): void;
  dispose(): void;
}

export function createTrainFleet(initialCapacity = INITIAL_CAPACITY): TrainFleet {
  const group = new THREE.Group();
  group.name = 'trains';
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.1 });
  const meshes = new Map<string, THREE.InstancedMesh>();
  const geometries = new Map<string, THREE.BufferGeometry>();

  const meshFor = (kind: string, needed: number): THREE.InstancedMesh => {
    const existing = meshes.get(kind);
    if (existing && existing.instanceMatrix.count >= needed) return existing;
    let geometry = geometries.get(kind);
    if (!geometry) {
      geometry = createTrainCarGeometry(kind);
      geometries.set(kind, geometry);
    }
    const capacity = Math.max(initialCapacity, existing ? existing.instanceMatrix.count * 2 : 0, needed);
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = `trains:${kind}`;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Its instances move every frame over a run kilometres long: the bounds three keeps for
    // culling would be stale or the whole run's.
    mesh.frustumCulled = false;
    mesh.count = 0;
    if (existing) {
      group.remove(existing);
      existing.dispose();
    }
    group.add(mesh);
    meshes.set(kind, mesh);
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
          if (mesh) mesh.count = 0;
          continue;
        }
        const mesh = meshFor(kind, list.length);
        list.forEach((car, index) => {
          // Turned to its heading, then tipped about its own width: nose up on a climb.
          euler.set(-car.pitch, car.yaw, 0, 'YXZ');
          rotation.setFromEuler(euler);
          matrix.compose(position.set(car.x, car.y, car.z), rotation, scale);
          mesh.setMatrixAt(index, matrix);
        });
        mesh.count = list.length;
        mesh.instanceMatrix.needsUpdate = true;
      }
    },
    dispose() {
      for (const mesh of meshes.values()) {
        group.remove(mesh);
        mesh.dispose();
      }
      meshes.clear();
      for (const geometry of geometries.values()) geometry.dispose();
      geometries.clear();
      material.dispose();
    },
  };
}
