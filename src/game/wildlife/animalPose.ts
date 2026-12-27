/**
 * How the animals hold themselves: the turn of each joint for a moment of a stride or a
 * wingbeat. Pure; wildlifeLayer.ts puts it on the shapes.
 *
 * Signs: pitch turns up toward the nose, so a neck goes down with it and a hanging leg back;
 * roll lifts the left (+x) side.
 */
import type { AnimalShape } from './animalShapes';

export interface JointTurn { pitch: number; yaw: number; roll: number; scale: number }

export interface AnimalPose {
  joints: JointTurn[];
  /** The whole animal over its feet, metres and radians. */
  lift: number;
  pitch: number;
  roll: number;
}

export function createAnimalPose(shape: AnimalShape): AnimalPose {
  return { joints: shape.parts.map(() => ({ pitch: 0, yaw: 0, roll: 0, scale: 1 })), lift: 0, pitch: 0, roll: 0 };
}

const smooth = (from: number, to: number, value: number) => {
  const t = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface GroundPoseInput {
  speed: number;
  /** Strides taken. */
  stride: number;
  /** 0 head up to 1 nose in the grass. */
  graze: number;
  /** Which way it looks, left of its nose, radians. */
  look: number;
  clock: number;
  buck: boolean;
}

/** Where in the stride each foot is, walking, trotting and bounding. */
const FEET: Readonly<Record<string, readonly [number, number, number]>> = {
  foreL: [0.25, 0, 0], foreR: [0.75, 0.5, 0.1], hindL: [0, 0.5, 0.5], hindR: [0.5, 0, 0.6],
};

export function poseGroundAnimal(shape: AnimalShape, kind: 'deer' | 'fox', input: GroundPoseInput, out: AnimalPose): AnimalPose {
  const { speed, stride, graze, look, clock } = input;
  const moving = smooth(0, 0.7, speed);
  const trot = smooth(1.6, 2.8, speed);
  const bound = smooth(5, 8, speed);
  const turn = stride * Math.PI * 2;
  const reach = moving * lerp(lerp(0.4, 0.5, trot), 0.95, bound);
  out.lift = bound * Math.max(0, Math.sin(turn + 0.8)) * (kind === 'deer' ? 0.42 : 0.14) + moving * (1 - bound) * Math.abs(Math.sin(turn)) * 0.02;
  out.pitch = -bound * Math.cos(turn + 0.8) * 0.16;
  out.roll = 0;
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const low = name.endsWith('Low');
    const foot = FEET[low ? name.slice(0, -3) : name];
    if (foot) {
      const phase = turn + lerp(lerp(foot[0], foot[1], trot), foot[2], bound) * Math.PI * 2;
      const hind = name.startsWith('hind');
      joint.pitch = low ? moving * Math.max(0, Math.cos(phase)) * lerp(0.7, hind ? 0.9 : 1.5, bound) : -reach * Math.sin(phase);
    } else if (name === 'neck') {
      joint.pitch = graze * (kind === 'deer' ? 1.85 : 1.05) + trot * 0.25 + bound * 0.15 + Math.sin(turn * 2) * 0.05 * moving;
      joint.yaw = look * 0.5 * (1 - graze);
    } else if (name === 'head') {
      joint.pitch = -graze * 0.35 - trot * 0.2 + graze * Math.sin(clock * 5) * 0.05;
      joint.yaw = look * 0.5 * (1 - graze);
    } else if (name === 'antlers') joint.scale = input.buck ? 1 : 0;
    else if (name === 'tail') {
      joint.pitch = lerp(-0.35, 0.3, trot) + bound * Math.sin(turn) * 0.2;
      joint.yaw = Math.sin(clock * 1.3) * 0.12 * (1 - bound) + Math.sin(turn) * 0.12 * moving;
    }
  });
  return out;
}

/** Half the thickness of each lying on its side, metres. */
const LYING_LIFT = { deer: 0.14, fox: 0.09, gull: 0.08 } as const;

/** Lays a pose already made over onto its right side, `share` of the way, and lets it go limp.
 * `afloat` for a gull in the water, half under. */
export function poseFallen(shape: AnimalShape, kind: 'deer' | 'fox' | 'gull', share: number, afloat: boolean, out: AnimalPose): AnimalPose {
  out.roll = lerp(out.roll, Math.PI / 2, share);
  out.pitch *= 1 - share;
  out.lift = lerp(out.lift, afloat ? 0 : LYING_LIFT[kind], share);
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    if (name === 'neck') {
      joint.pitch = lerp(joint.pitch, kind === 'deer' ? 0.5 : 0.2, share);
      // On its side "right" is down: the head goes on to the ground past the shoulder.
      joint.roll = (kind === 'deer' ? 0.18 : 0.1) * share;
    } else if (name === 'foreL') joint.pitch = lerp(joint.pitch, 0.3, share);
    else if (name === 'foreR') joint.pitch = lerp(joint.pitch, -0.15, share);
    else if (name === 'hindL') joint.pitch = lerp(joint.pitch, -0.35, share);
    else if (name === 'hindR') joint.pitch = lerp(joint.pitch, 0.1, share);
    else if (name.endsWith('Low')) joint.pitch = lerp(joint.pitch, 0.3, share);
  });
  return out;
}

export interface GullPoseInput {
  flying: boolean;
  ashore: boolean;
  bank: number;
  /** Up or down, metres a second. */
  climb: number;
  effort: number;
  beat: number;
  clock: number;
}

/** How far a floating gull sits under its own feet's height: the water takes its legs. */
const FLOAT_DRAUGHT = 0.16;

export function poseGull(shape: AnimalShape, input: GullPoseInput, out: AnimalPose): AnimalPose {
  const { flying, ashore, bank, climb, effort, beat, clock } = input;
  const turn = beat * Math.PI * 2;
  out.lift = flying ? -effort * Math.sin(turn) * 0.05 : ashore ? 0 : Math.sin(clock * 1.7) * 0.03 - FLOAT_DRAUGHT;
  out.pitch = flying ? -Math.max(-0.25, Math.min(0.35, climb * 0.12)) : 0;
  out.roll = flying ? -bank : ashore ? 0 : Math.sin(clock * 1.1) * 0.05;
  // Glides with the wings a little up and the tips level, as gulls do.
  const wing = effort * 0.7 * Math.sin(turn) + (1 - effort) * 0.16;
  const tip = effort * 0.55 * Math.sin(turn - 1.1) - (1 - effort) * 0.2;
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const side = name.endsWith('L') ? 1 : -1;
    if (name.startsWith('wing')) { joint.roll = side * wing; joint.scale = flying ? 1 : 0; }
    else if (name.startsWith('tip')) joint.roll = side * tip;
    else if (name.startsWith('fold')) joint.scale = flying ? 0 : 1;
    else if (name.startsWith('leg')) joint.scale = !flying && ashore ? 1 : 0;
    else if (name === 'head' && !flying) {
      // Looks one way, then another, and holds it.
      joint.yaw = Math.sin(Math.floor(clock * 0.45) * 2.4) * 0.9;
    }
  });
  return out;
}
