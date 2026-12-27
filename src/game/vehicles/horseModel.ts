/**
 * The horse: a skinned mesh (`src/assets/models/animals/horse.glb`, built by
 * scripts/rig-horse.mjs), posed bone by bone from what horseMotion.ts works out and coloured
 * by horseCoats.ts. The file is fetched once and copied for every horse.
 *
 * The file has no clips. Its bones all stand square to the world in the bind pose, which is
 * a stride of a gallop, so a bone's rotation here is how far it has turned from that stride.
 * Legs are solved to their hooves: the shoulder or haunch swings with the reach, and the two
 * bones under it bend to put the fetlock where the hoof needs it, fore knees forward and
 * hocks back.
 */
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { gltfLoader } from '@/game/gltfLoaders';
import { coatColour, horseCoat, horsePartOf, type HorsePart } from './horseCoats';
import {
  createHorseMotion, createHorsePose, HORSE_LEGS, sampleHorsePose, stepHorseMotion, type HorseMotion,
  type HorseMotionInput, type HorsePose,
} from './horseMotion';

const MODEL_URL = new URL('../../assets/models/animals/horse.glb', import.meta.url).href;

/** Where a rider sits on the back in the bind pose, metres. */
const SEAT = new THREE.Vector3(0, 1.375, -0.03);
/** How much higher the body stands than in the bind pose, whose legs are flung out. */
const STAND_RISE = 0.04;
/** How far fore or aft of its joint a fore and a hind hoof stands. */
const NEUTRAL_REACH = { fore: 0.01, hind: -0.18 } as const;
/** How much of a hoof's reach the shoulder or haunch swings to help with, radians a metre. */
const ROOT_SWING = 0.42;
/** How much longer the neck is let out to graze, as a share of itself. */
const NECK_LET_OUT = 0.35;
/** Half its thickness, which is how high its middle lies when it is on its side, metres. */
const LYING_LIFT = 0.27;

export interface HorseModel {
  /** Add this to the scene; driven by the caller each tick from `HorseState`. */
  group: THREE.Group;
  motion: HorseMotion;
  /** Moves it on by `dt` and poses it. `slope` is the ground's fall ahead, radians, nose
   * down positive, so all four feet meet a hill. */
  update(dt: number, input: HorseMotionInput, clock: number, slope?: number): void;
  /** Poses it dead on its side, `share` of the way over; `update` stands it up again. */
  lie(share: number, slope?: number): void;
  /** The frame a rider is posed in: the horse's own, tipped with the ground under it. */
  frame: THREE.Object3D;
  /** Where a rider sits in that frame, as last posed. */
  seat(out: THREE.Vector3): THREE.Vector3;
  /** Gives it the coat of `seed` (horseCoats.ts). */
  setCoat(seed: number): void;
  dispose(): void;
}

interface Leg {
  root: THREE.Bone;
  upper: THREE.Bone;
  lower: THREE.Bone;
  hoof: THREE.Bone;
  /** Bind-pose places in the horse's own plane, as (height, forward). */
  rootAt: THREE.Vector2;
  jointAt: THREE.Vector2;
  upperLength: number;
  lowerLength: number;
  /** Bind-pose directions, as angles forward of straight up. */
  upperAngle: number;
  lowerAngle: number;
  hoofAngle: number;
  hoofLength: number;
  /** The root's turn that brings its pair level: mid-gallop the two elbows, and the two
   * stifles, are not at quite the same place. */
  rootRest: number;
  /** Where the hoof stands, forward of the horse's middle. */
  neutral: number;
  fore: boolean;
}

/** Forward of straight up, 0 to a full turn. Not atan2's own half turn either way: every
 * bone of a leg points down, right where that jumps, and the middle of a pair either side of
 * the jump is straight up. */
const angleOf = (v: { x: number; y: number }) => {
  const angle = Math.atan2(v.y, v.x);
  return angle < 0 ? angle + Math.PI * 2 : angle;
};
/** Straight down to a hoof from its fetlock when it stands flat, forward of up. */
const PASTERN_ANGLE = Math.PI - 0.55;

/** Turns `v` (height, forward) forward by `angle`. */
const turned = (v: THREE.Vector2, angle: number) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return new THREE.Vector2(v.x * cos - v.y * sin, v.x * sin + v.y * cos);
};

/**
 * The two bones of a leg bent so its end is at `target` from its top: the angles, forward
 * of up, each points along. `bend` 1 puts the joint between them forward, -1 back. Out of
 * reach, the leg points straight at it.
 */
export function solveLeg(target: { x: number; y: number }, upper: number, lower: number, bend: 1 | -1): { upper: number; lower: number } {
  const distance = Math.min(upper + lower - 1e-4, Math.max(Math.abs(upper - lower) + 1e-4, Math.hypot(target.x, target.y)));
  const aim = angleOf(target);
  const atTop = Math.acos(Math.max(-1, Math.min(1, (upper * upper + distance * distance - lower * lower) / (2 * upper * distance))));
  // Angles grow forward from up and a leg points down, so the joint is put forward by
  // turning the upper bone back toward up: less angle.
  const first = aim - bend * atTop;
  const joint = { x: Math.cos(first) * upper, y: Math.sin(first) * upper };
  const end = { x: Math.cos(aim) * distance, y: Math.sin(aim) * distance };
  return { upper: first, lower: angleOf({ x: end.x - joint.x, y: end.y - joint.y }) };
}

/** Builds the poser over a loaded horse; apart from the loader so a test can hand it bones. */
export function createHorseModel(scene: THREE.Object3D): HorseModel {
  const bone = (name: string): THREE.Bone => {
    const found = scene.getObjectByName(name);
    if (!found) throw new Error(`horse.glb has no bone ${name}: rebuild it with scripts/rig-horse.mjs`);
    return found as THREE.Bone;
  };
  // Everything tips with the slope about the ground under it; the group itself is only
  // ever moved and turned, since its rotation.y is read back as the heading.
  const tilt = new THREE.Group();
  tilt.add(scene);
  const group = new THREE.Group();
  group.name = 'horse';
  group.add(tilt);

  group.updateMatrixWorld(true);
  const inverse = group.matrixWorld.clone().invert();
  const place = (name: string) => {
    const at = new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld).applyMatrix4(inverse);
    return new THREE.Vector2(at.y, at.z);
  };
  const body = bone('body');
  const bodyAt = body.position.clone();
  const neckLow = bone('neckLow');
  const neckHigh = bone('neckHigh');
  const head = bone('head');
  const neckHighAt = neckHigh.position.clone();
  const headAt = head.position.clone();
  const ears = [bone('earL'), bone('earR')];
  const tail = [bone('tail1'), bone('tail2'), bone('tail3')];

  const legs: Leg[] = HORSE_LEGS.map((name) => {
    const [root, joint, knee, fetlock, tip] = ['root', 'upper', 'lower', 'hoof', 'tip'].map((part) => place(name + part));
    const upper = knee.clone().sub(joint);
    const lower = fetlock.clone().sub(knee);
    const hoof = tip.clone().sub(fetlock);
    return {
      root: bone(`${name}root`), upper: bone(`${name}upper`), lower: bone(`${name}lower`), hoof: bone(`${name}hoof`),
      rootAt: root, jointAt: joint, upperLength: upper.length(), lowerLength: lower.length(),
      upperAngle: angleOf(upper), lowerAngle: angleOf(lower), hoofAngle: angleOf(hoof), hoofLength: hoof.length(),
      rootRest: 0, neutral: 0, fore: name.endsWith('F'),
    };
  });
  for (const [a, b] of [[legs[0], legs[1]], [legs[2], legs[3]]]) {
    const middle = (angleOf(a.jointAt.clone().sub(a.rootAt)) + angleOf(b.jointAt.clone().sub(b.rootAt))) / 2;
    const forward = (a.jointAt.y + b.jointAt.y) / 2;
    for (const leg of [a, b]) {
      leg.rootRest = middle - angleOf(leg.jointAt.clone().sub(leg.rootAt));
      leg.neutral = forward + (leg.fore ? NEUTRAL_REACH.fore : NEUTRAL_REACH.hind);
    }
  }

  const motion = createHorseMotion();
  const pose = createHorsePose();
  const bodyMid = new THREE.Vector2(bodyAt.y, bodyAt.z);

  const poseLegs = (from: HorsePose) => {
    legs.forEach((leg, index) => {
      const { reach, lift, toe } = from.legs[index];
      const swing = leg.rootRest + reach * -ROOT_SWING;
      // The leg's top, carried by the body's rise and tip and then by its own root.
      const rootAt = turned(leg.rootAt.clone().sub(bodyMid), from.pitch).add(bodyMid);
      rootAt.x += STAND_RISE + from.rise;
      const top = turned(leg.jointAt.clone().sub(leg.rootAt), from.pitch + swing).add(rootAt);
      const flat = PASTERN_ANGLE + toe;
      // The toe stays where the hoof is; tipping it lifts the fetlock over it.
      const fetlock = new THREE.Vector2(
        lift + 0.02 - Math.cos(flat) * leg.hoofLength,
        leg.neutral + reach + 0.06 - Math.sin(flat) * leg.hoofLength,
      );
      const solved = solveLeg(fetlock.sub(top), leg.upperLength, leg.lowerLength, leg.fore ? 1 : -1);
      const upper = solved.upper - leg.upperAngle;
      const lower = solved.lower - leg.lowerAngle;
      leg.root.rotation.x = swing;
      leg.upper.rotation.x = upper - from.pitch - swing;
      leg.lower.rotation.x = lower - upper;
      leg.hoof.rotation.x = flat - leg.hoofAngle - lower;
    });
  };

  const apply = (from: HorsePose) => {
    body.position.set(bodyAt.x, bodyAt.y + STAND_RISE + from.rise, bodyAt.z);
    body.rotation.set(from.pitch, 0, -from.roll);
    neckLow.rotation.set(from.neckLow, from.look * 0.45, 0, 'YXZ');
    neckHigh.rotation.set(from.neckHigh, from.look * 0.3, 0, 'YXZ');
    head.rotation.set(from.head, from.look * 0.35, 0, 'YXZ');
    neckHigh.position.copy(neckHighAt).multiplyScalar(1 + from.stretch * NECK_LET_OUT);
    head.position.copy(headAt).multiplyScalar(1 + from.stretch * NECK_LET_OUT);
    ears.forEach((ear, index) => { ear.rotation.x = -from.ears[index]; });
    // Falling away from the dock in a curve, not swung down like a pump handle.
    tail[0].rotation.set(-from.tail * 0.62, from.tailSwing * 0.5, 0, 'YXZ');
    tail[1].rotation.set(-from.tail * 0.42, from.tailSwing * 0.7, 0, 'YXZ');
    tail[2].rotation.set(-from.tail * 0.1, from.tailSwing * 0.9, 0, 'YXZ');
    poseLegs(from);
  };
  apply(sampleHorsePose(motion, 0, pose));

  const seatLocal = SEAT.clone().sub(bodyAt);
  return {
    group,
    frame: tilt,
    motion,
    update(dt, input, clock, slope = 0) {
      stepHorseMotion(motion, input, dt);
      tilt.rotation.set(slope, 0, 0);
      tilt.position.y = 0;
      apply(sampleHorsePose(motion, clock, pose));
    },
    lie(share, slope = 0) {
      tilt.rotation.set(slope, 0, share * Math.PI / 2);
      tilt.position.y = share * LYING_LIFT;
      const limp = createHorsePose();
      // The neck let down in front of it and the legs a little drawn up, none quite alike.
      limp.neckLow = 0.45 * share;
      limp.neckHigh = 0.2 * share;
      limp.tail = 0.9;
      limp.legs.forEach((leg, index) => {
        leg.reach = [0.16, 0.3, -0.12, 0.08][index] * share;
        leg.lift = [0.14, 0.05, 0.05, 0.16][index] * share;
        leg.toe = 0.5 * share;
      });
      apply(limp);
      neckLow.rotation.z = 0.12 * share;
    },
    seat(out) {
      return out.copy(seatLocal).applyQuaternion(body.quaternion).add(body.position);
    },
    setCoat(seed) {
      scene.traverse((object) => { if (object instanceof THREE.SkinnedMesh) paint(object, seed); });
    },
    dispose() {
      scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        for (const material of Array.isArray(object.material) ? object.material : [object.material]) material.dispose();
        if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
      });
    },
  };
}

/** What each vertex is, and the leg it is on, read once from the shipped colours. */
interface Parts { part: HorsePart[]; leg: number[] }
const partsOf = new WeakMap<THREE.BufferAttribute | THREE.InterleavedBufferAttribute, Parts>();

/** Below the knee or the hock a leg is its own colour; above it is the body's. */
function readParts(mesh: THREE.SkinnedMesh, source: THREE.BufferAttribute): Parts {
  const known = partsOf.get(source);
  if (known) return known;
  const bones = mesh.skeleton.bones.map((bone) => bone.name);
  const { skinIndex, skinWeight } = mesh.geometry.attributes;
  const parts: Parts = { part: [], leg: [] };
  for (let i = 0; i < source.count; i += 1) {
    const byte = (value: number) => Math.round(value * 255);
    parts.part.push(horsePartOf(byte(source.getX(i)), byte(source.getY(i)), byte(source.getZ(i))) ?? 'body');
    let heaviest = 0;
    for (let k = 1; k < 4; k += 1) if (skinWeight.getComponent(i, k) > skinWeight.getComponent(i, heaviest)) heaviest = k;
    const bone = bones[skinIndex.getComponent(i, heaviest)];
    parts.leg.push(/lower|hoof|tip/.test(bone) ? HORSE_LEGS.findIndex((name) => bone.startsWith(name)) : -1);
  }
  partsOf.set(source, parts);
  return parts;
}

const SHIPPED = 'shippedColour';
function paint(mesh: THREE.SkinnedMesh, seed: number): void {
  const { geometry } = mesh;
  const source = (mesh.userData[SHIPPED] ??= geometry.attributes.color) as THREE.BufferAttribute;
  const { part, leg } = readParts(mesh, source);
  const coat = horseCoat(seed);
  const own = geometry.attributes.color === source
    ? new THREE.BufferAttribute(new Uint8Array(source.count * 4), 4, true) : geometry.attributes.color as THREE.BufferAttribute;
  const at = geometry.attributes.position;
  for (let i = 0; i < source.count; i += 1) {
    const [r, g, b] = coatColour(coat, part[i], at.getX(i), at.getY(i), at.getZ(i), leg[i]);
    own.setXYZW(i, r, g, b, 1);
  }
  own.needsUpdate = true;
  geometry.setAttribute('color', own);
}

/** Round all a horse gets up to, from grazing to rearing: by its bind-pose bounds one with
 * its head down would blink out early. */
const REACH = new THREE.Sphere(new THREE.Vector3(0, 1.2, 0), 2.6);

let shipped: Promise<THREE.Object3D> | null = null;

/** A horse of its own in the coat of `seed`. The first call fetches the file. */
export async function loadHorseModel(seed: number): Promise<HorseModel> {
  shipped ??= gltfLoader().loadAsync(MODEL_URL).then((gltf) => gltf.scene);
  let scene: THREE.Object3D;
  try {
    scene = cloneSkinned(await shipped);
  } catch (error) {
    // Asked again, it is fetched again: a phone may only have been in a tunnel.
    shipped = null;
    throw error instanceof Error ? error : new Error(String(error));
  }
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.castShadow = true;
    object.receiveShadow = true;
    // Its own buffers and material, so that putting one horse away takes nothing from another.
    object.geometry = object.geometry.clone();
    object.material = (object.material as THREE.Material).clone();
    if (object instanceof THREE.SkinnedMesh) object.boundingSphere = REACH.clone();
  });
  const model = createHorseModel(scene);
  model.setCoat(seed);
  return model;
}
