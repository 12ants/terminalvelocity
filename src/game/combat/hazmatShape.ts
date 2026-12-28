/**
 * The hazmat man: `assets/models/props/hazmat.glb`, a still figure with no bones, made into
 * a shape jointed as the zombies are so that it walks, and goes in the same mesh as the rest
 * of the night (nightModels.ts) for no draw of its own.
 *
 * Its corners are shared out to the joints by where they are, and the triangles left whole:
 * one that spans a joint stretches over it, where cutting the figure up would open gaps.
 */
import * as THREE from 'three';
import { gltfLoader } from '@/game/gltfLoaders';
import type { AnimalPart, AnimalShape } from '@/game/wildlife/animalShapes';
import type { AnimalPose } from '@/game/wildlife/animalPose';
import { ENEMY_SPECS } from './enemies';
import { makeEyes, type NightPoseInput, type NightShape } from './nightShapes';

const MODEL_URL = new URL('../../assets/models/props/hazmat.glb', import.meta.url).href;

/** Room kept for one in the night's mesh, which is made before the model has arrived. */
export const HAZMAT_ROOM = { corners: 1850, entries: 3000 } as const;

/** The file's own height, units; everything about it below is in those. */
const FILE_HEIGHT = 4.27;
const SCALE = ENEMY_SPECS.hazmat.height / FILE_HEIGHT;

/** Name, parent and joint. */
const JOINTS = [
  ['body', -1, [0, 1.95, 0]],
  ['head', 0, [0, 3.55, 0]],
  ['armL', 0, [0.47, 3.32, -0.03]],
  ['armLLow', 2, [0.72, 2.7, -0.08]],
  ['armR', 0, [-0.47, 3.32, -0.03]],
  ['armRLow', 4, [-0.72, 2.7, -0.08]],
  ['legL', -1, [0.27, 1.9, 0]],
  ['legLLow', 6, [0.29, 1.12, 0]],
  ['legR', -1, [-0.27, 1.9, 0]],
  ['legRLow', 8, [-0.29, 1.12, 0]],
] as const;

/** Which joint a corner of the file goes with. */
function jointAt(x: number, y: number, z: number): number {
  const aside = Math.abs(x);
  const right = x < 0 ? 2 : 0;
  // The filter hangs from the mask, lower than the collar behind it.
  if ((y > 3.62 && aside < 0.35) || (y > 3.4 && z > 0.29)) return 1;
  // The arms hang out from the sides, further the lower.
  if (y > 1.7 && aside > 0.42 + Math.max(0, 2.95 - y) * 0.3) return (y < 2.72 ? 3 : 2) + right;
  // The seat of the suit hangs between the legs and goes with neither.
  if (y < 1.72 && aside > 0.04) return (y < 1.1 ? 7 : 6) + right;
  return 0;
}

export function hazmatShapeFrom(scene: THREE.Object3D): NightShape {
  scene.updateMatrixWorld(true);
  // One list of corners a joint, each joint's to lie together in the shape's arrays.
  const joints = JOINTS.map(() => ({ positions: [] as number[], normals: [] as number[], colors: [] as number[] }));
  const triangles: Array<readonly [number, number]> = [];
  const point = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const turn = new THREE.Matrix3();
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry as THREE.BufferGeometry;
    const { color } = object.material as THREE.MeshStandardMaterial;
    const position = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const index = geometry.getIndex()!;
    turn.getNormalMatrix(object.matrixWorld);
    const corners: Array<readonly [number, number]> = [];
    for (let c = 0; c < position.count; c += 1) {
      point.fromBufferAttribute(position, c).applyMatrix4(object.matrixWorld);
      normal.fromBufferAttribute(normals, c).applyMatrix3(turn).normalize();
      const j = jointAt(point.x, point.y, point.z);
      const joint = joints[j];
      corners.push([j, joint.positions.length / 3]);
      joint.positions.push(point.x * SCALE, point.y * SCALE, point.z * SCALE);
      joint.normals.push(normal.x, normal.y, normal.z);
      joint.colors.push(color.r, color.g, color.b);
    }
    for (let k = 0; k < index.count; k += 1) triangles.push(corners[index.getX(k)]);
  });

  let from = 0;
  const parts: AnimalPart[] = JOINTS.map(([name, parent, [x, y, z]], j) => {
    const to = from + joints[j].positions.length / 3;
    const part: AnimalPart = { name, parent, pivot: [x * SCALE, y * SCALE, z * SCALE], from, to };
    from = to;
    return part;
  });
  if (from > HAZMAT_ROOM.corners || triangles.length > HAZMAT_ROOM.entries) {
    throw new Error(`hazmat.glb has ${from} corners and ${triangles.length} index entries: raise HAZMAT_ROOM`);
  }
  const body: AnimalShape = {
    parts,
    positions: new Float32Array(joints.flatMap(({ positions }) => positions)),
    normals: new Float32Array(joints.flatMap(({ normals }) => normals)),
    colors: new Float32Array(joints.flatMap(({ colors }) => colors)),
    index: new Uint16Array(triangles.map(([j, corner]) => parts[j].from + corner)),
  };
  // Its two lenses, lit from within.
  return { body, eyes: makeEyes(parts, { aside: 0.12 * SCALE, y: 3.965 * SCALE, z: 0.345 * SCALE, size: 0.022, colour: 0xc9a24e }) };
}

let loading: Promise<NightShape> | null = null;

export function loadHazmatShape(): Promise<NightShape> {
  if (!loading) {
    loading = gltfLoader().loadAsync(MODEL_URL).then(({ scene }) => hazmatShapeFrom(scene));
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/** Metres of ground a full stride covers, on its round and coming for the walker. */
const STRIDE = [1.35, 2] as const;

/** Upright and unhurried on its round; coming, it leans in with both gloves out. */
export function poseHazmat(shape: AnimalShape, { speed, walked, clock, id, strike, coming }: NightPoseInput, out: AnimalPose): AnimalPose {
  const moving = speed > 0 ? 1 : 0;
  const turn = (walked / STRIDE[coming ? 1 : 0] + id * 0.31) * Math.PI * 2;
  const at = clock + id * 1.7;
  const breath = Math.sin(at * 2.2);
  const reach = coming ? 1 : 0;
  out.pitch = 0;
  out.roll = Math.sin(turn) * 0.04 * moving;
  out.lift = -0.025 + Math.abs(Math.sin(turn)) * 0.03 * moving;
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const low = name.endsWith('Low');
    const s = name.startsWith('armL') || name.startsWith('legL') ? 1 : -1;
    const phase = turn + (s > 0 ? 0 : Math.PI);
    if (name === 'body') {
      joint.pitch = 0.04 + breath * 0.012 + reach * 0.14 + strike * 0.12;
      joint.yaw = Math.sin(turn) * 0.09 * moving;
    } else if (name === 'head') {
      // Standing, it looks slowly from side to side.
      joint.yaw = Math.sin(at * 0.7) * (moving ? 0.15 : 0.6) * (1 - reach);
      joint.pitch = -reach * 0.1;
    } else if (name.startsWith('leg')) {
      const swing = coming ? 0.62 : 0.42;
      joint.pitch = low ? 0.06 + moving * Math.max(0, Math.cos(phase)) * (coming ? 0.9 : 0.6) : -0.03 - moving * Math.sin(phase) * swing;
    } else if (low) {
      joint.pitch = -0.2 - reach * 0.25;
    } else {
      joint.pitch = Math.sin(phase) * 0.35 * moving * (1 - reach) - reach * (s > 0 ? 1.05 : 0.8) - strike * 0.5;
      // The file holds its arms out from its sides.
      joint.roll = -s * 0.22;
    }
  });
  return out;
}
