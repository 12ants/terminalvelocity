/**
 * The horde's zombie in every moment it is ever drawn in, worked out once: each corner's place
 * in each frame of each clip, a row a frame, in a small texture the vertex shader reads. Turning
 * three hundred bodies' joints each frame, as nightModels.ts does for eight, would be a
 * quarter of a million corners' arithmetic and five megabytes sent to the phone, sixty times a
 * second; this is a few rows of numbers, sent once.
 */
import * as THREE from 'three';
import { createAnimalPose, type AnimalPose } from '@/game/wildlife/animalPose';
import type { AnimalShape } from '@/game/wildlife/animalShapes';
import { writeAnimal } from '@/game/wildlife/wildlifeLayer';
import { buildHordeZombie } from '../nightShapes';
import type { HordeClip } from './hordeMind';

/** Frames of each clip, in the order of their rows. All but the last go round. */
const FRAMES: ReadonlyArray<readonly [HordeClip, number]> = [['run', 16], ['climb', 12], ['claw', 12], ['brace', 8], ['fall', 1]];
export const CLIPS = (() => {
  const clips = {} as Record<HordeClip, { from: number; count: number }>;
  let from = 0;
  for (const [clip, count] of FRAMES) {
    clips[clip] = { from, count };
    from += count;
  }
  return clips;
})();
export const FRAME_ROWS = FRAMES.reduce((sum, [, count]) => sum + count, 0);

/** Those with a foot on what is under them, whatever their knees do. */
const STANDING: ReadonlySet<HordeClip> = new Set<HordeClip>(['run', 'claw', 'brace']);

/** How a zombie of the horde holds itself, `phase` of the way round a clip. Pitch swings a
 * hanging limb back and a body's top forward. */
export function poseHorde(shape: AnimalShape, clip: HordeClip, phase: number, out: AnimalPose): AnimalPose {
  const turn = phase * Math.PI * 2;
  const beat = Math.sin(turn);
  out.pitch = out.roll = 0;
  // Off the ground between one stride and the next.
  out.lift = clip === 'run' ? Math.abs(Math.cos(turn)) * 0.05 : 0;
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const low = name.endsWith('Low');
    const s = name.startsWith('armL') || name.startsWith('legL') ? 1 : -1;
    const own = Math.sin(turn + (s > 0 ? 0 : Math.PI));
    const late = Math.cos(turn + (s > 0 ? 0 : Math.PI));
    const part = name === 'body' || name === 'head' ? name : name.startsWith('arm') ? 'arm' : 'leg';
    if (clip === 'run') {
      if (part === 'body') { joint.pitch = 0.44; joint.yaw = beat * 0.2; joint.roll = beat * 0.07; }
      else if (part === 'head') { joint.pitch = -0.36; joint.roll = 0.2 + beat * 0.14; }
      // One arm out after the player, the other flailing.
      else if (part === 'arm') joint.pitch = low ? -0.35 - late * 0.25 : (s > 0 ? -1.75 : -1.05) - own * (s > 0 ? 0.25 : 0.7);
      else joint.pitch = low ? 0.3 + Math.max(0, late) * 1.35 : -0.25 - own * 0.9;
    } else if (clip === 'climb') {
      if (part === 'body') { joint.pitch = 0.3; joint.roll = beat * 0.16; }
      else if (part === 'head') joint.pitch = -0.6;
      else if (part === 'arm') { joint.pitch = low ? -0.45 - late * 0.45 : -2.45 - own * 0.55; joint.roll = low ? 0 : s * 0.12; }
      else joint.pitch = low ? 1.35 + late * 0.45 : -1 + own * 0.6;
    } else if (clip === 'claw') {
      if (part === 'body') { joint.pitch = 0.3 + Math.abs(beat) * 0.12; joint.yaw = beat * 0.25; }
      else if (part === 'head') { joint.pitch = -0.25; joint.roll = beat * 0.15; }
      else if (part === 'arm') joint.pitch = low ? -0.5 + late * 0.35 : -1.75 - own * 0.65;
      else joint.pitch = low ? 0.35 : -0.15 - s * 0.25;
    } else if (clip === 'brace') {
      // Bent under whoever is on its back, hands against what is ahead.
      if (part === 'body') { joint.pitch = 0.85 + beat * 0.04; joint.roll = beat * 0.06; }
      else if (part === 'head') { joint.pitch = -0.2; joint.roll = beat * 0.1; }
      else if (part === 'arm') joint.pitch = low ? -0.3 : -1.9 - own * 0.15;
      else joint.pitch = low ? 1 : -0.55 - s * 0.3;
    } else {
      // Gone limp, limbs wherever they were flung.
      if (part === 'head') { joint.pitch = -0.5; joint.roll = 0.5; }
      else if (part === 'arm') { joint.pitch = low ? -0.5 : s > 0 ? -2.3 : -0.5; joint.roll = low ? 0 : s * 0.8; }
      else if (part === 'leg') { joint.pitch = low ? 0.7 : s > 0 ? -0.5 : 0.15; joint.roll = low ? 0 : s * 0.25; }
    }
  });
  return out;
}

export interface HordeBake {
  /** The triangles alone: where the corners are is the textures'. */
  index: Uint16Array;
  corners: number;
  /** FRAME_ROWS rows of `corners` places. */
  poses: THREE.DataTexture;
  /** A row of colours for each set of clothes, as square roots, for the sake of the dark ones in
   * a byte; 1 in the fourth where it shines by itself, which the eyes do. */
  coats: THREE.DataTexture;
  coatCount: number;
  dispose(): void;
}

const asData = (texture: THREE.DataTexture) => {
  texture.magFilter = texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
};

/** In steps of a pose each: all at once it was a thirtieth of a second on a fast computer, and a
 * stop on a phone just as the horde is called. */
export function* bakeHordeJob(lean: boolean): Generator<void, HordeBake, void> {
  const { shape: { body, eyes }, coats } = buildHordeZombie(lean);
  const solid = body.positions.length / 3;
  const corners = solid + eyes.positions.length / 3;
  const index = new Uint16Array(body.index.length + eyes.index.length);
  index.set(body.index);
  for (let k = 0; k < eyes.index.length; k += 1) index[body.index.length + k] = eyes.index[k] + solid;

  const places = new Uint16Array(corners * FRAME_ROWS * 4);
  const at = new Float32Array(corners * 3);
  const unused = new Float32Array(corners * 3);
  const pose = createAnimalPose(body);
  const root = new THREE.Matrix4();
  for (const [clip, count] of FRAMES) {
    for (let frame = 0; frame < count; frame += 1) {
      poseHorde(body, clip, frame / count, pose);
      root.makeTranslation(0, pose.lift, 0);
      writeAnimal(body, pose, root, at, unused, 0);
      if (STANDING.has(clip)) {
        // Down onto its lower foot: bent legs are shorter than straight ones.
        let low = Infinity;
        for (let c = 0; c < solid; c += 1) low = Math.min(low, at[c * 3 + 1]);
        root.makeTranslation(0, pose.lift - low, 0);
        writeAnimal(body, pose, root, at, unused, 0);
      }
      writeAnimal(eyes, pose, root, at, unused, solid);
      const row = (CLIPS[clip].from + frame) * corners * 4;
      for (let c = 0; c < corners; c += 1) {
        for (let axis = 0; axis < 3; axis += 1) places[row + c * 4 + axis] = THREE.DataUtils.toHalfFloat(at[c * 3 + axis]);
      }
      yield;
    }
  }

  const colours = new Uint8Array(corners * coats.length * 4);
  // Weeks of dirt: the clothes' own colours, in the sun and by the hundred, were a school outing.
  const grime = (rgb: ArrayLike<number>, k: number, axis: number) => 0.7 * (rgb[k + axis] * 0.72 + ((rgb[k] + rgb[k + 1] + rgb[k + 2]) / 3) * 0.28);
  const byte = (linear: number) => Math.round(Math.sqrt(Math.max(0, Math.min(1, linear))) * 255);
  coats.forEach((coat, row) => {
    for (let c = 0; c < corners; c += 1) {
      const to = (row * corners + c) * 4;
      const from = c < solid ? coat : eyes.colors;
      const k = (c < solid ? c : c - solid) * 3;
      for (let axis = 0; axis < 3; axis += 1) colours[to + axis] = byte(c < solid ? grime(from, k, axis) : from[k + axis]);
      colours[to + 3] = c < solid ? 0 : 255;
    }
  });
  const poses = asData(new THREE.DataTexture(places, corners, FRAME_ROWS, THREE.RGBAFormat, THREE.HalfFloatType));
  const coatTexture = asData(new THREE.DataTexture(colours, corners, coats.length));
  return {
    index, corners, poses, coats: coatTexture, coatCount: coats.length,
    dispose() {
      poses.dispose();
      coatTexture.dispose();
    },
  };
}

/** All of it now, for the tests. */
export function bakeHorde(lean: boolean): HordeBake {
  const job = bakeHordeJob(lean);
  for (;;) {
    const step = job.next();
    if (step.done) return step.value;
  }
}
