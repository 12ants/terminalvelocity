#!/usr/bin/env node
/**
 * Bakes the player characters in src/assets/models/player onto the boxman's skeleton, so
 * every one of them walks, runs, jumps, sits and gets into cars with the boxman's 34 clips
 * (boxmanAnimation.ts) and nothing in the game has to know which body it is driving.
 *
 * The source models come rigged every which way (Rigify, Mixamo, a three-bone-per-limb
 * humanoid, a bird's rig on a janitor, no rig at all), and a clip only means something on
 * the skeleton it was keyed on. So rather than retarget 34 clips onto six rigs at runtime,
 * each mesh is moved onto a copy of the boxman's fourteen bones, once, here:
 *
 * 1. The mesh is measured in its bind pose and scaled to BOXMAN_HEIGHT, feet on 0.
 * 2. Its arms are swung down to hang the way the boxman's do, a few degrees out
 *    (`armSplay`), by its own rig's weights. A T-posed body skinned as it stands would be
 *    rotated ninety degrees by every frame of every clip, and four-weight linear skinning
 *    pinches a shoulder turned that far; posed down first, a walk moves it only a little.
 * 3. A copy of the boxman's skeleton is fitted to its joints: the same names, parents and
 *    order, bones moved to its hips, shoulders, elbows and knees. A limb that still does not
 *    point the boxman's way (an unrigged body cannot be posed) has its bind rotation swung
 *    to match, which the clips' absolute rotations then undo.
 * 4. Its own skin weights are summed onto the fourteen bones through characterRigs.mjs's
 *    bone patterns; whatever has no usable bone is weighted by where it is on the body.
 * 5. The boxman's clips are copied across. Rotations are copied as they are; the
 *    translations (the boxman's shoulders and hips are keyed in position as well) are
 *    re-based on the fitted rest and scaled to the new proportions, or every frame would
 *    put the bones back where the boxman's are and leave the arms off the shoulders.
 *
 * The source file is rewritten rather than rebuilt, so its materials and textures come
 * through untouched, save that unlit materials are lit (an unlit body glows at night) and
 * spec/gloss ones are converted to metal/rough (three.js reads only the latter).
 *
 * glTF-Transform is not a dependency of the project; point --tools at a directory it is
 * installed in, the same one scripts/compress-models.mjs uses:
 *
 *   node scripts/rig-characters.mjs --tools /tmp/gltf-tools [--source <dir>] [--out <dir>] [id ...]
 *
 * `--source` is where the models to bake are, for the main characters, which are built
 * (build-main-characters.mjs) rather than kept.
 *
 * Every output is then compressed with compress-models.mjs's steps (meshopt, WebP).
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder as ThreeMeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { CHARACTER_RIGS } from './lib/characterRigs.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BOXMAN_PATH = join(ROOT, 'src/assets/models/gta/boxman.glb');
const SOURCE_DIR = join(ROOT, 'src/assets/models/player');
/** boxmanModel.ts's BOXMAN_HEIGHT: baked at the size the game shows it, so the loader's
 * own measure-and-scale is a no-op. */
const HEIGHT = 1.75;

const BOXMAN_BONES = [
  'root', 'butt_bone', 'body_IK', 'arm_upperL', 'arm_lowerL', 'body_lower', 'body_upper', 'head',
  'arm_upperR', 'arm_lowerR', 'leg_upperR', 'leg_lowerR', 'leg_upperL', 'leg_lowerL',
];
const WEIGHTED = new Set(['body_lower', 'body_upper', 'head', 'arm_upperL', 'arm_lowerL', 'arm_upperR', 'arm_lowerR',
  'leg_upperL', 'leg_lowerL', 'leg_upperR', 'leg_lowerR']);
const SIDES = [['L', 1], ['R', -1]];

function usage() {
  return 'Usage: node scripts/rig-characters.mjs --tools <dir> [--source <dir>] [--out <dir>] [--no-compress] [id ...]';
}

const argv = process.argv.slice(2);
let tools = null;
let outDir = join(SOURCE_DIR, 'rigged');
let sourceDir = SOURCE_DIR;
let compress = true;
const only = [];
for (let index = 0; index < argv.length; index += 1) {
  const arg = argv[index];
  if (arg === '--tools') tools = argv[++index];
  else if (arg === '--out') outDir = resolve(argv[++index]);
  else if (arg === '--source') sourceDir = resolve(argv[++index]);
  else if (arg === '--no-compress') compress = false;
  else if (arg === '--help' || arg === '-h') {
    console.log(usage());
    process.exit(0);
  } else only.push(arg);
}
if (!tools) {
  console.error(usage());
  process.exit(1);
}

const toolsRequire = createRequire(resolve(tools, 'package.json'));
const load = (name) => import(pathToFileURL(toolsRequire.resolve(name)).href);
const { NodeIO, PropertyType } = await load('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = await load('@gltf-transform/extensions');
const { dedup, metalRough, prune, resample, textureCompress } = await load('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = await load('meshoptimizer');
const sharp = (await load('sharp')).default;
await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

// ---------------------------------------------------------------------------------------
// three.js in Node: geometry, skins and clips parse; textures cannot (no DOM), and are
// not needed here, since the output keeps the source file's own.

globalThis.self ??= globalThis;
async function loadThree(path) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(ThreeMeshoptDecoder);
  const bytes = readFileSync(path);
  const warn = console.warn;
  const error = console.error;
  console.warn = () => {};
  console.error = () => {};
  try {
    return await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
  } finally {
    console.warn = warn;
    console.error = error;
  }
}

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const v3 = (array) => new THREE.Vector3(...array);
const fmt = (v) => `(${v.toArray().map((n) => n.toFixed(3)).join(', ')})`;
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** A direction turned `degrees` out from the body about the forward axis, on `sign`'s side. */
function splay(direction, degrees, sign) {
  return direction.clone().applyAxisAngle(Z, sign * THREE.MathUtils.degToRad(degrees));
}
function pivoted(rotation, pivot) {
  return new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z)
    .multiply(new THREE.Matrix4().makeRotationFromQuaternion(rotation))
    .multiply(new THREE.Matrix4().makeTranslation(-pivot.x, -pivot.y, -pivot.z));
}
/** Distance from `p` to the segment a–b, and how far along it (unclamped) `p` projects. */
function segment(p, a, b) {
  const ab = b.clone().sub(a);
  const t = p.clone().sub(a).dot(ab) / ab.lengthSq();
  const closest = a.clone().addScaledVector(ab, Math.min(1, Math.max(0, t)));
  return { distance: p.distanceTo(closest), t };
}

// ---------------------------------------------------------------------------------------
// The boxman: his bones' rest transforms, where his joints are in the game's metres, and
// his clips.

async function readBoxman() {
  const gltf = await loadThree(BOXMAN_PATH);
  gltf.scene.updateMatrixWorld(true);
  let skinned = null;
  gltf.scene.traverse((object) => { if (object.isSkinnedMesh) skinned = object; });
  const bones = skinned.skeleton.bones;
  const names = bones.map((bone) => bone.name);
  if (JSON.stringify(names) !== JSON.stringify(BOXMAN_BONES)) {
    throw new Error(`The boxman's joints changed: ${names.join(', ')}`);
  }
  const rawNames = bones.map((bone) => gltf.parser.json.nodes[gltf.parser.associations.get(bone).nodes].name);
  const bounds = new THREE.Box3().setFromObject(gltf.scene, true);
  const scale = HEIGHT / (bounds.max.y - bounds.min.y);
  const info = {};
  for (const bone of bones) {
    const position = new THREE.Vector3();
    const rotation = new THREE.Quaternion();
    const size = new THREE.Vector3();
    bone.matrixWorld.decompose(position, rotation, size);
    const parentScale = new THREE.Vector3();
    bone.parent.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), parentScale);
    const parentRotation = new THREE.Quaternion();
    bone.parent.matrixWorld.decompose(new THREE.Vector3(), parentRotation, new THREE.Vector3());
    info[bone.name] = {
      // In the game's metres, feet on 0.
      position: position.sub(new THREE.Vector3(0, bounds.min.y, 0)).multiplyScalar(scale),
      rotation,
      parent: bones.includes(bone.parent) ? bone.parent.name : null,
      rest: bone.position.clone(),
      parentScale: parentScale.x,
      parentRotation,
    };
  }
  const direction = (name) => Y.clone().applyQuaternion(info[name].rotation).normalize();
  return { gltf, names, rawNames, info, direction, scale, clips: gltf.animations };
}

// ---------------------------------------------------------------------------------------
// A source character, in its bind pose, in the game's metres.

/** Every bone's head where the mesh draws it, as the shader places a vertex fixed to it. */
function skinJoints(meshes, turn) {
  const joints = new Map();
  for (const mesh of meshes) {
    if (!mesh.isSkinnedMesh) continue;
    const toRendered = turn.clone().multiply(mesh.matrixWorld).multiply(mesh.bindMatrixInverse);
    for (const bone of mesh.skeleton.bones) {
      if (!joints.has(bone.name)) joints.set(bone.name, new THREE.Vector3().setFromMatrixPosition(bone.matrixWorld).applyMatrix4(toRendered));
    }
  }
  return joints;
}

/**
 * Each vertex's transform as the shader would draw it in the skeleton's current pose. By
 * hand rather than by getVertexPosition, which came back with player_1's bind pose
 * hundreds of metres out.
 */
function vertexMatrices(mesh) {
  const geometry = mesh.geometry;
  const count = geometry.attributes.position.count;
  if (!mesh.isSkinnedMesh) return Array.from({ length: count }, () => mesh.matrixWorld.clone());
  const bones = mesh.skeleton.bones.map((bone, index) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, mesh.skeleton.boneInverses[index]));
  const outer = mesh.matrixWorld.clone().multiply(mesh.bindMatrixInverse);
  return Array.from({ length: count }, (_, index) => {
    const blend = new THREE.Matrix4().makeScale(0, 0, 0);
    blend.elements[15] = 0;
    for (let k = 0; k < 4; k += 1) {
      const weight = geometry.attributes.skinWeight.getComponent(index, k);
      if (weight === 0) continue;
      const bone = bones[geometry.attributes.skinIndex.getComponent(index, k)];
      for (let e = 0; e < 16; e += 1) blend.elements[e] += bone.elements[e] * weight;
    }
    return outer.clone().multiply(blend).multiply(mesh.bindMatrix);
  });
}

/** The 24 turns that take axes onto axes. */
const AXIS_TURNS = (() => {
  const turns = [];
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (const [a, b, c] of [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]) {
    for (const signs of [[1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1], [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1]]) {
      const columns = [a, b, c].map((axis, k) => v3(axes[axis]).multiplyScalar(signs[k]));
      const turn = new THREE.Matrix4().makeBasis(...columns);
      if (turn.determinant() > 0) turns.push(turn);
    }
  }
  return turns;
})();

/** A point cloud centred on its mean and scaled to unit spread. */
function normalisedCloud(points) {
  const mean = points.reduce((acc, p) => acc.add(p), new THREE.Vector3()).divideScalar(points.length);
  const spread = Math.sqrt(points.reduce((acc, p) => acc + p.distanceToSquared(mean), 0) / points.length);
  return points.map((p) => p.clone().sub(mean).divideScalar(spread));
}

async function readSource(rig) {
  const gltf = await loadThree(join(sourceDir, rig.source));
  const meshes = [];
  gltf.scene.traverse((object) => { if (object.isMesh) meshes.push(object); });
  const raw = (mesh, matrices) => matrices.map((matrix, index) => new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, index).applyMatrix4(matrix));

  // The bind pose is the one the mesh was modelled in. The file's node pose need not be
  // (player_1 is saved mid-stride), and the weights only mean what they say in this one.
  // But the bind pose is in the skin's own frame, which need not be upright: player_1's
  // and the janitor's are z-up, and show upright only because their bones carry the turn.
  // The turn is whichever of the 24 axis-aligned ones best lays the bind pose's vertices
  // over the file pose's: a stride's lean is no axis turn, so it is not taken along.
  gltf.scene.updateMatrixWorld(true);
  const shown = normalisedCloud(meshes.flatMap((mesh) => raw(mesh, vertexMatrices(mesh))));
  // pose() reads a root bone's parent's world matrix, so those have to be current first.
  for (const mesh of meshes) if (mesh.isSkinnedMesh) mesh.skeleton.pose();
  gltf.scene.updateMatrixWorld(true);
  const bindMatrices = meshes.map((mesh) => vertexMatrices(mesh));
  const bind = normalisedCloud(meshes.flatMap((mesh, index) => raw(mesh, bindMatrices[index])));
  let upright = AXIS_TURNS[0];
  let best = Infinity;
  for (const turn of AXIS_TURNS) {
    let error = 0;
    for (let index = 0; index < bind.length; index += 1) error += bind[index].clone().applyMatrix4(turn).distanceToSquared(shown[index]);
    if (error < best) {
      best = error;
      upright = turn;
    }
  }

  const parts = meshes.map((mesh, meshIndex) => {
    const geometry = mesh.geometry;
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    const matrices = bindMatrices[meshIndex].map((matrix) => upright.clone().multiply(matrix));
    const positions = raw(mesh, matrices);
    const normals = matrices.map((matrix, index) => new THREE.Vector3().fromBufferAttribute(geometry.attributes.normal, index)
      .applyMatrix3(new THREE.Matrix3().getNormalMatrix(matrix)).normalize());
    const influences = [];
    if (mesh.isSkinnedMesh) {
      const joints = geometry.attributes.skinIndex;
      const weights = geometry.attributes.skinWeight;
      for (let index = 0; index < positions.length; index += 1) {
        const list = [];
        for (let k = 0; k < 4; k += 1) {
          const weight = weights.getComponent(index, k);
          if (weight > 0) list.push([mesh.skeleton.bones[joints.getComponent(index, k)].name, weight]);
        }
        influences.push(list);
      }
    }
    return { mesh, positions, normals, influences, association: gltf.parser.associations.get(mesh) };
  });

  const joints = skinJoints(meshes, upright);

  // Scaled to HEIGHT, feet on 0, centred over the hips (or the bounds, without a rig).
  const bounds = new THREE.Box3();
  for (const part of parts) for (const p of part.positions) bounds.expandByPoint(p);
  const scale = HEIGHT / (bounds.max.y - bounds.min.y);
  const hipsBone = rig.joints?.hips ? [...joints.keys()].find((name) => rig.joints.hips.test(name)) : null;
  const centre = bounds.getCenter(new THREE.Vector3());
  const anchor = hipsBone ? joints.get(hipsBone) : centre;
  const origin = new THREE.Vector3(anchor.x, bounds.min.y, anchor.z);
  const normalise = (p) => p.sub(origin).multiplyScalar(scale);
  for (const part of parts) for (const p of part.positions) normalise(p);
  for (const p of joints.values()) normalise(p);
  return { gltf, parts, joints };
}

// ---------------------------------------------------------------------------------------

const LANDMARKS = ['hips', 'chest', 'neck', 'shoulderL', 'elbowL', 'wristL', 'shoulderR', 'elbowR', 'wristR',
  'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR'];

function landmarksFor(rig, joints) {
  const found = {};
  for (const [key, pattern] of Object.entries(rig.joints ?? {})) {
    const name = [...joints.keys()].find((bone) => pattern.test(bone));
    if (!name) throw new Error(`${rig.id}: no bone matches ${key} ${pattern}`);
    found[key] = joints.get(name).clone();
  }
  for (const [key, value] of Object.entries(rig.landmarks ?? {})) found[key] = v3(value);
  for (const key of LANDMARKS) {
    if (found[key] || !key.endsWith('R')) continue;
    const left = found[`${key.slice(0, -1)}L`];
    if (left) found[key] = new THREE.Vector3(-left.x, left.y, left.z);
  }
  if (!found.hips && found.hipL && found.hipR) found.hips = found.hipL.clone().add(found.hipR).multiplyScalar(0.5);
  if (!found.chest && found.hips && found.neck) found.chest = found.hips.clone().lerp(found.neck, 0.45);
  const missing = LANDMARKS.filter((key) => !found[key]);
  if (missing.length) throw new Error(`${rig.id}: no landmark for ${missing.join(', ')}`);
  return found;
}

function boneTarget(rig, name) {
  for (const [pattern, target] of rig.bones) if (pattern.test(name)) return target;
  return null;
}

/**
 * Swings the arms down to the boxman's, `armSplay` out: a rigid turn per upper arm, forearm
 * and clavicle, blended per vertex by weigh()'s `pose` list (the source's own bones where
 * it has them, the classifier's guess where not). Returns the posed landmarks.
 */
function poseArms(rig, source, marks, boxman) {
  const transforms = new Map();
  const posed = { ...marks };
  for (const [side, sign] of SIDES) {
    const shoulder = marks[`shoulder${side}`];
    const elbow = marks[`elbow${side}`];
    const wrist = marks[`wrist${side}`];
    const upperTarget = splay(boxman.direction(`arm_upper${side}`), rig.armSplay, sign);
    const lowerTarget = splay(boxman.direction(`arm_lower${side}`), rig.armSplay, sign);
    const upper = new THREE.Quaternion().setFromUnitVectors(elbow.clone().sub(shoulder).normalize(), upperTarget);
    const upperMatrix = pivoted(upper, shoulder);
    const elbow1 = elbow.clone().applyMatrix4(upperMatrix);
    const wrist1 = wrist.clone().applyMatrix4(upperMatrix);
    const lower = new THREE.Quaternion().setFromUnitVectors(wrist1.clone().sub(elbow1).normalize(), lowerTarget);
    const lowerMatrix = pivoted(lower, elbow1).multiply(upperMatrix);
    const clavicleMatrix = pivoted(new THREE.Quaternion().slerp(upper, 0.5), shoulder);
    transforms.set(`arm_upper${side}`, upperMatrix);
    transforms.set(`arm_lower${side}`, lowerMatrix);
    transforms.set(`clavicle${side}`, clavicleMatrix);
    posed[`elbow${side}`] = elbow1;
    posed[`wrist${side}`] = wrist.clone().applyMatrix4(lowerMatrix);
  }
  for (const part of source.parts) {
    part.positions = part.positions.map((p, index) => {
      const out = new THREE.Vector3();
      for (const [key, weight] of part.pose[index]) {
        const matrix = transforms.get(key);
        out.addScaledVector(matrix ? p.clone().applyMatrix4(matrix) : p, weight);
      }
      return out;
    });
    part.normals = part.normals.map((n, index) => {
      const out = new THREE.Vector3();
      for (const [key, weight] of part.pose[index]) {
        const matrix = transforms.get(key);
        out.addScaledVector(matrix ? n.clone().transformDirection(matrix) : n, weight);
      }
      return out.normalize();
    });
  }
  return posed;
}

/**
 * Where a vertex with no usable bone belongs, by where it is on the body: arms by their
 * reach from the shoulder, the head above the neck, legs below the hips split by side,
 * the rest torso. Joints blend over a band so a bend creases rather than tears.
 */
function classify(p, marks, rig, pieces = null) {
  const out = {};
  const add = (bone, weight) => { if (weight > 0) out[bone] = (out[bone] ?? 0) + weight; };
  const band = 0.06;
  let rest = 1;
  const armRadius = rig.armRadius ?? 0.085;
  for (const [side, sign] of SIDES) {
    const shoulder = marks[`shoulder${side}`];
    const elbow = marks[`elbow${side}`];
    const wrist = marks[`wrist${side}`];
    const handEnd = wrist.clone().addScaledVector(wrist.clone().sub(elbow), 0.5);
    const upper = segment(p, shoulder, elbow);
    const lower = segment(p, elbow, handEnd);
    // A body modelled with its arms as pieces of their own says outright which vertices
    // are arm. Reach alone cannot: an arm hanging against the waist is nearer the flank
    // than the arm's own far side is, and one or the other gets dragged along.
    if (pieces?.sides.has(side)) {
      if (pieces.arm !== side) continue;
    } else {
      const inner = Math.abs(shoulder.x) * (rig.armInner ?? 0.7);
      if (p.x * sign < inner || p.y > shoulder.y + armRadius) continue;
      if (Math.min(upper.distance, lower.distance) > armRadius) continue;
    }
    const lowerShare = smoothstep(0.85, 1.15, upper.t);
    const armShare = smoothstep(-0.1, 0.25, upper.t);
    add(`arm_lower${side}`, armShare * lowerShare);
    add(`arm_upper${side}`, armShare * (1 - lowerShare));
    add('body_upper', 1 - armShare);
    return out;
  }
  const head = smoothstep(marks.neck.y - band / 2, marks.neck.y + band / 2, p.y);
  add('head', head);
  rest -= head;
  const side = p.x >= 0 ? 'L' : 'R';
  const hip = marks[`hip${side}`];
  const knee = marks[`knee${side}`];
  const leg = rest * (1 - smoothstep(hip.y - band, hip.y + band / 2, p.y));
  const shin = smoothstep(knee.y + band / 2, knee.y - band / 2, p.y);
  add(`leg_lower${side}`, leg * shin);
  add(`leg_upper${side}`, leg * (1 - shin));
  rest -= leg;
  const upperBody = smoothstep(marks.chest.y - band, marks.chest.y + band, p.y);
  add('body_upper', rest * upperBody);
  add('body_lower', rest * (1 - upperBody));
  return out;
}

/**
 * The mesh's separate pieces (vertices welded by position, joined by triangles), and which
 * of them are arms: a piece wholly to one side whose middle lies along that side's arm.
 * Returns a lookup from vertex to `{ arm, sides }`, or null if no piece is an arm.
 */
function armPieces(part, marks) {
  const geometry = part.mesh.geometry;
  const count = part.positions.length;
  const weld = new Map();
  const id = new Int32Array(count);
  for (let index = 0; index < count; index += 1) {
    const key = part.positions[index].toArray().map((n) => n.toFixed(4)).join(',');
    if (!weld.has(key)) weld.set(key, weld.size);
    id[index] = weld.get(key);
  }
  const parent = Array.from({ length: weld.size }, (_, index) => index);
  const find = (a) => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]];
    return a;
  };
  const triangles = geometry.index ? geometry.index.array : Array.from({ length: count }, (_, index) => index);
  for (let t = 0; t < triangles.length; t += 3) {
    const a = find(id[triangles[t]]);
    parent[find(id[triangles[t + 1]])] = a;
    parent[find(id[triangles[t + 2]])] = a;
  }
  const groups = new Map();
  for (let index = 0; index < count; index += 1) {
    const root = find(id[index]);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(index);
  }
  const armOf = new Map();
  for (const [root, members] of groups) {
    for (const [side, sign] of SIDES) {
      if (!members.every((index) => part.positions[index].x * sign > 0.02)) continue;
      const middle = members.reduce((acc, index) => acc.add(part.positions[index]), new THREE.Vector3()).divideScalar(members.length);
      const shoulder = marks[`shoulder${side}`];
      const elbow = marks[`elbow${side}`];
      const wrist = marks[`wrist${side}`];
      const near = Math.min(segment(middle, shoulder, elbow).distance, segment(middle, elbow, wrist).distance);
      if (near < 0.12 && members.length < count / 3) armOf.set(root, side);
    }
  }
  if (!armOf.size) return null;
  const sides = new Set(armOf.values());
  return (index) => ({ arm: armOf.get(find(id[index])) ?? null, sides });
}

/**
 * Each vertex's weights on the boxman's bones (`skin`), and the blend poseArms turns it by
 * (`pose`). Weighed in the bind pose, before the arms come down: posed first, a hanging
 * hand sits by the thigh and the classifier would hand it to the leg.
 */
function weigh(rig, source, marks) {
  const unmapped = new Map();
  let strays = 0;
  const poseKey = (bone) => (bone.startsWith('arm_') ? bone : null);
  for (const part of source.parts) {
    part.pieces = armPieces(part, marks);
    part.pose = [];
    part.skin = part.positions.map((p, index) => {
      const sum = {};
      const pose = [];
      // A vertex with no weight at all (ps1's jacket strings) would be skinned to the origin
      // and drawn as a line to the ground; it is weighted by where it is instead.
      const influences = part.influences[index] ?? [];
      let auto = influences.reduce((acc, [, weight]) => acc + weight, 0) > 1e-4 ? 0 : 1;
      for (const [bone, weight] of auto ? [] : influences) {
        const target = boneTarget(rig, bone);
        if (target && target !== 'auto' && !reaches(target, p, marks)) {
          auto += weight;
          if (weight >= 0.05) strays += 1;
        } else if (target && target !== 'auto') {
          sum[target] = (sum[target] ?? 0) + weight;
          const clavicle = SIDES.find(([side]) => rig.clavicle?.[side]?.test(bone));
          pose.push([clavicle ? `clavicle${clavicle[0]}` : poseKey(target), weight]);
        } else {
          auto += weight;
          if (!target) unmapped.set(bone, (unmapped.get(bone) ?? 0) + weight);
        }
      }
      if (auto > 1e-4) {
        for (const [bone, weight] of Object.entries(classify(p, marks, rig, part.pieces?.(index)))) {
          sum[bone] = (sum[bone] ?? 0) + auto * weight;
          pose.push([poseKey(bone), auto * weight]);
        }
      }
      part.pose.push(pose);
      const top = Object.entries(sum).filter(([bone]) => WEIGHTED.has(bone)).sort((a, b) => b[1] - a[1]).slice(0, 4);
      const total = top.reduce((acc, [, weight]) => acc + weight, 0);
      return top.map(([bone, weight]) => [BOXMAN_BONES.indexOf(bone), weight / total]);
    });
  }
  if (unmapped.size) {
    console.warn(`  unmapped bones (weighted by position): ${[...unmapped].map(([bone, w]) => `${bone} ${w.toFixed(1)}`).join(', ')}`);
  }
  if (strays) console.warn(`  ${strays} weights on a bone out of reach (weighted by position)`);
}

/** Where on the body each of the boxman's bones is, as a segment through the landmarks. */
function boneSegment(target, marks) {
  const side = target.slice(-1);
  switch (target.replace(/[LR]$/, '')) {
    case 'head': return [marks.neck, marks.neck.clone().add(new THREE.Vector3(0, 0.3, 0))];
    case 'body_upper': return [marks.chest, marks.neck];
    case 'body_lower': return [marks.hips, marks.chest];
    case 'arm_upper': return [marks[`shoulder${side}`], marks[`elbow${side}`]];
    case 'arm_lower': return [marks[`elbow${side}`], marks[`wrist${side}`]];
    case 'leg_upper': return [marks[`hip${side}`], marks[`knee${side}`]];
    case 'leg_lower': return [marks[`knee${side}`], marks[`ankle${side}`]];
    default: return null;
  }
}

/**
 * Whether a source weight onto `target` is believable for a vertex at `p`. ps1's file has
 * two vertices at the feet weighted to the top of the head; trusted, a roll stretches them
 * into black strings from the hands to below the ground.
 */
function reaches(target, p, marks) {
  const ends = boneSegment(target, marks);
  return !ends || segment(p, ends[0], ends[1]).distance < 0.45;
}

/** The boxman's skeleton moved onto `marks`: each bone's world rest transform. */
function fitSkeleton(rig, boxman, marks) {
  const place = {
    root: new THREE.Vector3(0, 0, marks.hips.z),
    butt_bone: marks.hips, body_IK: marks.hips, body_lower: marks.hips,
    body_upper: marks.chest, head: marks.neck,
  };
  const limbs = {};
  for (const [side, sign] of SIDES) {
    place[`arm_upper${side}`] = marks[`shoulder${side}`];
    place[`arm_lower${side}`] = marks[`elbow${side}`];
    place[`leg_upper${side}`] = marks[`hip${side}`];
    place[`leg_lower${side}`] = marks[`knee${side}`];
    // The way each limb points once the splay the clips should keep is taken off.
    limbs[`arm_upper${side}`] = splay(marks[`elbow${side}`].clone().sub(marks[`shoulder${side}`]).normalize(), -rig.armSplay, sign);
    limbs[`arm_lower${side}`] = splay(marks[`wrist${side}`].clone().sub(marks[`elbow${side}`]).normalize(), -rig.armSplay, sign);
    limbs[`leg_upper${side}`] = marks[`knee${side}`].clone().sub(marks[`hip${side}`]).normalize();
    limbs[`leg_lower${side}`] = marks[`ankle${side}`].clone().sub(marks[`knee${side}`]).normalize();
  }
  const world = {};
  for (const name of BOXMAN_BONES) {
    let rotation = boxman.info[name].rotation.clone();
    if (limbs[name]) {
      const swing = new THREE.Quaternion().setFromUnitVectors(boxman.direction(name), limbs[name]);
      const degrees = THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, Math.abs(swing.w))));
      if (degrees > 2) console.log(`  ${name} bind swung ${degrees.toFixed(1)}°`);
      rotation = swing.multiply(rotation);
    }
    world[name] = { position: place[name].clone(), rotation };
  }
  return world;
}

/** Each bone's rest transform in its parent's frame. */
function localsOf(boxman, world) {
  const local = {};
  for (const name of BOXMAN_BONES) {
    const parent = boxman.info[name].parent;
    const { position, rotation } = world[name];
    if (!parent) {
      local[name] = { position: position.clone(), rotation: rotation.clone() };
      continue;
    }
    const inverse = world[parent].rotation.clone().invert();
    local[name] = {
      position: position.clone().sub(world[parent].position).applyQuaternion(inverse),
      rotation: inverse.clone().multiply(rotation),
    };
  }
  return local;
}

/**
 * The boxman's clips on the fitted skeleton. A translation key is his rest plus an offset;
 * the offset is carried into the new parent's frame, in metres, scaled by how this body's
 * proportions compare (`ratio`), and added to this skeleton's rest.
 */
function retargetClips(boxman, world, local, marks) {
  const box = (name) => boxman.info[name].position;
  const hipRatio = marks.hips.y / box('butt_bone').y;
  const torsoRatio = (marks.neck.y - marks.hips.y) / (box('head').y - box('butt_bone').y);
  const ratio = { root: hipRatio, butt_bone: hipRatio, body_IK: hipRatio, arm_upperL: torsoRatio, arm_upperR: torsoRatio, head: torsoRatio };
  return boxman.clips.map((clip) => ({
    name: clip.name,
    tracks: clip.tracks.map((track) => {
      const [bone, property] = track.name.split('.');
      const values = Float32Array.from(track.values);
      if (property === 'position') {
        const info = boxman.info[bone];
        const parent = info.parent;
        // Offsets are in the parent's frame; the boxman's parent frames carry his
        // armature's scale, and the fitted skeleton's do not.
        const toNew = (parent ? world[parent].rotation.clone().invert() : new THREE.Quaternion())
          .multiply(parent ? boxman.info[parent].rotation : new THREE.Quaternion());
        const factor = info.parentScale * boxman.scale * (ratio[bone] ?? 1);
        const offset = new THREE.Vector3();
        for (let index = 0; index < values.length; index += 3) {
          offset.fromArray(values, index).sub(info.rest).multiplyScalar(factor).applyQuaternion(toNew).add(local[bone].position);
          offset.toArray(values, index);
        }
      }
      return { bone, property, times: Float32Array.from(track.times), values };
    }),
  }));
}

// ---------------------------------------------------------------------------------------
// Writing: the source document, its nodes, skins and clips replaced.

const PATHS = { position: 'translation', quaternion: 'rotation', scale: 'scale' };

async function write(rig, boxman, source, world, local, clips, path) {
  const document = await io.read(join(sourceDir, rig.source));
  const root = document.getRoot();
  const buffer = root.listBuffers()[0];
  const accessor = (type, array) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);

  // Lit, metal/rough materials: see the header.
  const used = root.listExtensionsUsed().map((extension) => extension.extensionName);
  if (used.includes('KHR_materials_pbrSpecularGlossiness')) await document.transform(metalRough());
  for (const material of root.listMaterials()) {
    if (material.getExtension('KHR_materials_unlit')) {
      material.setExtension('KHR_materials_unlit', null);
      material.setMetallicFactor(0).setRoughnessFactor(1);
    }
  }
  for (const extension of root.listExtensionsUsed()) {
    if (['KHR_materials_unlit', 'EXT_meshopt_compression'].includes(extension.extensionName)) extension.dispose();
  }

  for (const animation of root.listAnimations()) animation.dispose();
  for (const skin of root.listSkins()) skin.dispose();
  for (const node of root.listNodes()) node.dispose();
  for (const scene of root.listScenes().slice(1)) scene.dispose();
  const scene = root.listScenes()[0] ?? document.createScene();
  root.setDefaultScene(scene);

  const armature = document.createNode('Armature');
  scene.addChild(armature);
  const bones = {};
  BOXMAN_BONES.forEach((name, index) => {
    bones[name] = document.createNode(boxman.rawNames[index])
      .setTranslation(local[name].position.toArray())
      .setRotation(local[name].rotation.toArray());
  });
  for (const name of BOXMAN_BONES) {
    const parent = boxman.info[name].parent;
    (parent ? bones[parent] : armature).addChild(bones[name]);
  }
  const inverseBinds = new Float32Array(BOXMAN_BONES.length * 16);
  BOXMAN_BONES.forEach((name, index) => {
    new THREE.Matrix4().compose(world[name].position, world[name].rotation, new THREE.Vector3(1, 1, 1))
      .invert().toArray(inverseBinds, index * 16);
  });
  const skin = document.createSkin('boxman')
    .setSkeleton(bones.root)
    .setInverseBindMatrices(accessor('MAT4', inverseBinds));
  for (const name of BOXMAN_BONES) skin.addJoint(bones[name]);

  const meshes = root.listMeshes();
  const placed = new Set();
  for (const part of source.parts) {
    const mesh = meshes[part.association.meshes];
    const primitive = mesh.listPrimitives()[part.association.primitives ?? 0];
    const count = part.positions.length;
    const positions = new Float32Array(count * 3);
    const normals = new Float32Array(count * 3);
    const joints = new Uint8Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let index = 0; index < count; index += 1) {
      part.positions[index].toArray(positions, index * 3);
      part.normals[index].toArray(normals, index * 3);
      part.skin[index].forEach(([joint, weight], k) => {
        joints[index * 4 + k] = joint;
        weights[index * 4 + k] = weight;
      });
    }
    for (const semantic of primitive.listSemantics()) {
      if (/^(JOINTS|WEIGHTS)_|^TANGENT$/.test(semantic)) primitive.setAttribute(semantic, null);
    }
    for (const target of primitive.listTargets()) primitive.removeTarget(target);
    primitive.setAttribute('POSITION', accessor('VEC3', positions));
    primitive.setAttribute('NORMAL', accessor('VEC3', normals));
    primitive.setAttribute('JOINTS_0', accessor('VEC4', joints));
    primitive.setAttribute('WEIGHTS_0', accessor('VEC4', weights));
    if (!placed.has(mesh)) {
      placed.add(mesh);
      scene.addChild(document.createNode(rig.id).setMesh(mesh).setSkin(skin));
    }
  }

  for (const clip of clips) {
    const animation = document.createAnimation(clip.name);
    for (const track of clip.tracks) {
      const sampler = document.createAnimationSampler()
        .setInput(accessor('SCALAR', track.times))
        .setOutput(accessor(track.property === 'quaternion' ? 'VEC4' : 'VEC3', track.values))
        .setInterpolation('LINEAR');
      animation.addSampler(sampler).addChannel(document.createAnimationChannel()
        .setTargetNode(bones[track.bone]).setTargetPath(PATHS[track.property]).setSampler(sampler));
    }
  }

  await document.transform(
    prune({ keepAttributes: true, keepIndices: true, keepLeaves: true }),
    dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MATERIAL] }),
  );
  if (compress) {
    await document.transform(
      resample({ tolerance: 1e-4 }),
      textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 88 }),
    );
    document.createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  }
  writeFileSync(path, await io.writeBinary(document));
}

// ---------------------------------------------------------------------------------------

const boxman = await readBoxman();
mkdirSync(outDir, { recursive: true });
for (const rig of CHARACTER_RIGS) {
  if (only.length && !only.includes(rig.id)) continue;
  console.log(`${rig.id} <- ${rig.source}`);
  const source = await readSource(rig);
  let marks = landmarksFor(rig, source.joints);
  weigh(rig, source, marks);
  if (rig.pose !== false) marks = poseArms(rig, source, marks, boxman);
  for (const key of LANDMARKS) console.log(`  ${key.padEnd(10)} ${fmt(marks[key])}`);
  const world = fitSkeleton(rig, boxman, marks);
  const local = localsOf(boxman, world);
  const clips = retargetClips(boxman, world, local, marks);
  const path = join(outDir, `${rig.id}.glb`);
  await write(rig, boxman, source, world, local, clips, path);
  console.log(`  -> ${path}`);
}
