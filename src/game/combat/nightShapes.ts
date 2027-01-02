/**
 * The zombies, the stalker and the wolf as shapes, and how they hold themselves. Built and
 * jointed as the wild animals are (wildlife/animalShapes.ts): lofted rings coloured by the
 * corner, no files, no textures, no skinning. nightModels.ts writes them all into one mesh.
 *
 * Metres, y up, facing +z, their left at +x. A limb is lofted downward, so a ring's `top`
 * colour is its front. Pitch swings a hanging limb back, and a body's top forward.
 */
import { createBuilder, leg, type AnimalPart, type AnimalShape, type Builder } from '@/game/wildlife/animalShapes';
import { poseGroundAnimal, type AnimalPose } from '@/game/wildlife/animalPose';
import type { NightKind } from './haunts';

/** A shape, and its eyes as a shape with the same joints, drawn unlit so they shine. */
export interface NightShape {
  body: AnimalShape;
  eyes: AnimalShape;
}

/** Corners in each pair of eyes, the same for all, so the mesh they go in never changes. */
const EYE_SIDES = 4;
export const EYE_CORNERS = 2 * 2 * EYE_SIDES;

type Which = 'body' | 'eyes';

function eyes(b: Builder, aside: number, y: number, z: number, size: number, colour: number): void {
  for (const side of [-1, 1]) {
    b.loft([
      { at: [side * aside, y, z - size], w: size, h: size, top: colour },
      { at: [side * aside, y, z + size * 0.4], w: size * 0.7, h: size * 0.6, top: colour },
    ], EYE_SIDES);
  }
}

/** Eyes alone, for a body made elsewhere: jointed as it is, and turning with its head. */
export function makeEyes(parts: readonly AnimalPart[], { aside, y, z, size, colour }: { aside: number; y: number; z: number; size: number; colour: number }): AnimalShape {
  const b = createBuilder();
  for (const { name, parent, pivot } of parts) {
    b.part(name, parent < 0 ? null : parts[parent].name, pivot, () => { if (name === 'head') eyes(b, aside, y, z, size, colour); });
  }
  return b.done();
}

/** The same shape with about a third of the corners: every other ring, half the sides, and
 * without what is only three-sided to begin with. Its joints are the same. */
function thinned(b: Builder): Builder {
  return {
    ...b,
    loft(rings, sides) {
      if (sides <= 3) return;
      b.loft(rings.filter((_, k) => k % 2 === 0 || k === rings.length - 1), Math.max(3, Math.ceil(sides / 2)));
    },
  };
}

function make(build: (b: Builder, which: Which, solid: (draw: () => void) => () => void) => void, lean = false): NightShape {
  const one = (which: Which) => {
    const b = lean ? thinned(createBuilder()) : createBuilder();
    build(b, which, (draw) => (which === 'body' ? draw : () => {}));
    return b.done();
  };
  return { body: one('body'), eyes: one('eyes') };
}

interface Clothes { skin: number; shirt: number; trousers: number; hair: number; shoe: number }

const GORE = 0x3f0f0c;

/** The dead: a person's build in what they were buried or last at work in, one sleeve gone. */
const buildZombie = ({ skin, shirt, trousers, hair, shoe }: Clothes, lean = false) => make((b, which, solid) => {
  b.part('body', null, [0, 0.92, 0], solid(() => {
    // Neck, then the shirt with a stain down its front, then what holds the trousers up.
    b.loft([
      { at: [0, 1.56, 0.03], w: 0.055, h: 0.06, top: skin },
      { at: [0, 1.42, 0], w: 0.07, h: 0.07, top: skin },
    ], 7);
    b.loft([
      { at: [0, 1.47, 0], w: 0.09, h: 0.075, top: shirt },
      { at: [0, 1.42, 0], w: 0.2, h: 0.105, top: shirt },
      { at: [0, 1.28, 0.01], w: 0.205, h: 0.13, top: GORE, under: shirt },
      { at: [0, 1.1, 0.01], w: 0.17, h: 0.12, top: shirt },
      { at: [0, 0.93, 0], w: 0.175, h: 0.12, top: shirt },
      { at: [0.02, 0.84, 0], w: 0.19, h: 0.13, top: shirt },
    ], 9);
    b.loft([
      { at: [0, 0.98, 0], w: 0.15, h: 0.1, top: trousers },
      { at: [0, 0.8, 0], w: 0.165, h: 0.11, top: trousers },
    ], 8);
  }));
  b.part('head', 'body', [0, 1.5, 0.01], () => {
    if (which === 'eyes') { eyes(b, 0.036, 1.665, 0.112, 0.014, 0xd9e08a); return; }
    b.loft([
      { at: [0, 1.79, 0], w: 0.05, h: 0.055, top: hair },
      { at: [0, 1.755, 0.005], w: 0.083, h: 0.1, top: hair },
      { at: [0, 1.71, 0.01], w: 0.09, h: 0.112, top: skin, under: hair },
      { at: [0, 1.665, 0.01], w: 0.084, h: 0.1, top: 0x2b2a22, under: hair },
      { at: [0, 1.625, 0.015], w: 0.078, h: 0.108, top: skin },
      { at: [0, 1.585, 0.02], w: 0.062, h: 0.095, top: GORE, under: skin },
      { at: [0, 1.53, 0.035], w: 0.04, h: 0.066, top: skin },
    ], 8);
  });
  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const sleeve = s > 0 ? shirt : skin;
    const x = s * 0.225;
    b.part(`arm${side}`, 'body', [x, 1.4, 0], solid(() => b.loft([
      { at: [x - s * 0.02, 1.45, 0], w: 0.05, h: 0.06, top: shirt },
      { at: [x, 1.37, 0], w: 0.056, h: 0.062, top: shirt },
      { at: [x + s * 0.015, 1.25, 0], w: 0.044, h: 0.05, top: sleeve },
      { at: [x + s * 0.02, 1.12, 0], w: 0.038, h: 0.042, top: sleeve },
    ], 6)));
    b.part(`arm${side}Low`, `arm${side}`, [x + s * 0.02, 1.12, 0], solid(() => {
      b.loft([
        { at: [x + s * 0.02, 1.14, 0], w: 0.038, h: 0.042, top: sleeve },
        { at: [x + s * 0.02, 0.98, 0], w: 0.031, h: 0.034, top: skin },
        { at: [x + s * 0.02, 0.88, 0], w: 0.024, h: 0.027, top: skin },
        { at: [x + s * 0.02, 0.82, 0.005], w: 0.024, h: 0.044, top: skin },
        { at: [x + s * 0.02, 0.76, 0.01], w: 0.016, h: 0.036, top: GORE },
      ], 6);
      for (const finger of [-0.022, 0.004, 0.03]) {
        b.loft([
          { at: [x + s * 0.02, 0.775, 0.008 + finger], w: 0.009, h: 0.009, top: skin },
          { at: [x + s * 0.008, 0.69, 0.012 + finger * 1.3], w: 0.005, h: 0.005, top: GORE },
        ], 3);
      }
    }));
  }
  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.092;
    b.part(`leg${side}`, null, [x, 0.88, 0], solid(() => b.loft([
      { at: [x, 0.92, 0], w: 0.08, h: 0.092, top: trousers },
      { at: [x, 0.7, 0], w: 0.078, h: 0.088, top: trousers },
      { at: [x, 0.46, 0], w: 0.056, h: 0.064, top: trousers },
    ], 7)));
    b.part(`leg${side}Low`, `leg${side}`, [x, 0.47, 0], solid(() => {
      b.loft([
        { at: [x, 0.49, 0], w: 0.056, h: 0.064, top: trousers },
        { at: [x, 0.3, -0.008], w: 0.054, h: 0.064, top: trousers },
        { at: [x, s > 0 ? 0.09 : 0.2, 0], w: 0.056, h: 0.064, top: trousers },
      ], 7);
      // One trouser leg is torn off at the shin.
      b.loft([
        { at: [x, 0.24, 0], w: 0.036, h: 0.042, top: skin },
        { at: [x, 0.07, 0], w: 0.032, h: 0.036, top: skin },
      ], 5);
      b.loft([
        { at: [x, 0.045, -0.085], w: 0.036, h: 0.04, top: shoe },
        { at: [x, 0.05, 0.02], w: 0.046, h: 0.048, top: shoe },
        { at: [x, 0.03, 0.165], w: 0.034, h: 0.028, top: shoe },
      ], 6);
    }));
  }
}, lean);

/** Too tall, too thin, arms to its knees and a face like bone. */
const buildStalker = () => make((b, which, solid) => {
  const hide = 0x1b1d22;
  const rib = 0x34373e;
  const bone = 0xb9b3a4;
  const claw = 0x6e675a;
  b.part('body', null, [0, 1.18, 0], solid(() => {
    b.loft([
      { at: [0, 1.98, 0.09], w: 0.045, h: 0.05, top: hide },
      { at: [0, 1.82, 0.03], w: 0.085, h: 0.07, top: hide },
      { at: [0, 1.77, 0], w: 0.21, h: 0.095, top: rib, under: hide },
      { at: [0, 1.7, 0], w: 0.185, h: 0.125, top: hide },
      { at: [0, 1.63, 0], w: 0.172, h: 0.128, top: rib, under: hide },
      { at: [0, 1.56, 0], w: 0.158, h: 0.118, top: hide },
      { at: [0, 1.49, 0], w: 0.142, h: 0.112, top: rib, under: hide },
      { at: [0, 1.35, -0.01], w: 0.085, h: 0.065, top: hide },
      { at: [0, 1.2, 0], w: 0.12, h: 0.08, top: hide },
      { at: [0, 1.1, 0], w: 0.09, h: 0.07, top: hide },
    ], 8);
  }));
  b.part('head', 'body', [0, 1.92, 0.07], () => {
    if (which === 'eyes') { eyes(b, 0.042, 2.12, 0.192, 0.019, 0xfff3c4); return; }
    b.loft([
      { at: [0, 2.28, 0.03], w: 0.04, h: 0.05, top: hide },
      { at: [0, 2.23, 0.06], w: 0.082, h: 0.11, top: bone, under: hide },
      { at: [0, 2.12, 0.08], w: 0.08, h: 0.112, top: bone, under: hide },
      { at: [0, 2.05, 0.095], w: 0.056, h: 0.1, top: bone, under: hide },
      { at: [0, 1.99, 0.105], w: 0.046, h: 0.082, top: 0x0a0a0b, under: hide },
      { at: [0, 1.92, 0.115], w: 0.026, h: 0.05, top: bone, under: hide },
    ], 8);
    for (const side of [-1, 1]) {
      b.loft([
        { at: [side * 0.042, 2.165, 0.17], w: 0.026, h: 0.022, top: 0x060607 },
        { at: [side * 0.042, 2.085, 0.168], w: 0.022, h: 0.022, top: 0x060607 },
      ], 5);
    }
  });
  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.225;
    b.part(`arm${side}`, 'body', [x, 1.74, 0], solid(() => b.loft([
      { at: [x - s * 0.02, 1.79, 0], w: 0.036, h: 0.045, top: rib, under: hide },
      { at: [x, 1.72, 0], w: 0.042, h: 0.046, top: hide },
      { at: [x + s * 0.02, 1.5, 0], w: 0.027, h: 0.032, top: hide },
      { at: [x + s * 0.03, 1.26, 0], w: 0.031, h: 0.034, top: hide },
    ], 6)));
    b.part(`arm${side}Low`, `arm${side}`, [x + s * 0.03, 1.27, 0], solid(() => {
      b.loft([
        { at: [x + s * 0.03, 1.29, 0], w: 0.031, h: 0.034, top: hide },
        { at: [x + s * 0.03, 1.1, 0], w: 0.028, h: 0.032, top: hide },
        { at: [x + s * 0.03, 0.84, 0], w: 0.017, h: 0.02, top: hide },
        { at: [x + s * 0.03, 0.75, 0], w: 0.02, h: 0.05, top: rib },
      ], 6);
      for (const finger of [-0.036, -0.012, 0.014, 0.04]) {
        b.loft([
          { at: [x + s * 0.03, 0.77, finger], w: 0.009, h: 0.009, top: rib },
          { at: [x + s * 0.034, 0.65, finger * 1.7], w: 0.007, h: 0.007, top: claw },
          { at: [x + s * 0.008, 0.52, finger * 1.9 + 0.02], w: 0.002, h: 0.002, top: bone },
        ], 3);
      }
    }));
  }
  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.075;
    b.part(`leg${side}`, null, [x, 1.14, 0], solid(() => b.loft([
      { at: [x, 1.18, 0], w: 0.058, h: 0.066, top: hide },
      { at: [x, 0.95, 0], w: 0.05, h: 0.06, top: hide },
      { at: [x, 0.6, 0], w: 0.034, h: 0.04, top: rib, under: hide },
    ], 6)));
    b.part(`leg${side}Low`, `leg${side}`, [x, 0.61, 0], solid(() => {
      b.loft([
        { at: [x, 0.63, 0], w: 0.034, h: 0.04, top: rib, under: hide },
        { at: [x, 0.42, -0.02], w: 0.034, h: 0.044, top: hide },
        { at: [x, 0.06, 0], w: 0.022, h: 0.026, top: hide },
      ], 6);
      b.loft([
        { at: [x, 0.03, -0.05], w: 0.02, h: 0.028, top: hide },
        { at: [x, 0.03, 0.08], w: 0.038, h: 0.028, top: hide },
        { at: [x, 0.012, 0.21], w: 0.02, h: 0.01, top: claw },
      ], 5);
    }));
  }
});

/** The fox's joints on a bigger, rougher animal: deep in the chest, ruffed at the neck. */
const buildWolf = () => make((b, which, solid) => {
  const coat = 0x5f5d59;
  const back = 0x33333a;
  const pale = 0xa39a8b;
  const sock = 0x776f63;
  const dark = 0x18171a;
  b.part('body', null, [0, 0.66, 0], solid(() => b.loft([
    { at: [0, 0.7, -0.56], w: 0.07, h: 0.09, top: back, under: coat },
    { at: [0, 0.69, -0.42], w: 0.13, h: 0.165, top: back, under: coat },
    { at: [0, 0.69, -0.12], w: 0.125, h: 0.145, top: back, under: pale },
    { at: [0, 0.66, 0.18], w: 0.155, h: 0.215, top: back, under: pale },
    { at: [0, 0.7, 0.38], w: 0.14, h: 0.2, top: back, under: pale },
    { at: [0, 0.76, 0.5], w: 0.09, h: 0.13, top: coat, under: pale },
  ], 8)));
  b.part('neck', 'body', [0, 0.74, 0.38], solid(() => b.loft([
    { at: [0, 0.74, 0.32], w: 0.135, h: 0.185, top: back, under: pale },
    { at: [0, 0.85, 0.5], w: 0.13, h: 0.155, top: coat, under: pale },
    { at: [0, 0.93, 0.62], w: 0.085, h: 0.095, top: coat, under: pale },
  ], 7)));
  b.part('head', 'neck', [0, 0.9, 0.58], () => {
    if (which === 'eyes') { eyes(b, 0.047, 0.988, 0.762, 0.014, 0xffb63a); return; }
    b.loft([
      { at: [0, 0.94, 0.55], w: 0.08, h: 0.085, top: back, under: pale },
      { at: [0, 0.95, 0.66], w: 0.1, h: 0.09, top: coat, under: pale },
      { at: [0, 0.94, 0.76], w: 0.066, h: 0.066, top: coat, under: pale },
      { at: [0, 0.915, 0.83], w: 0.042, h: 0.044, top: coat, under: pale },
      { at: [0, 0.9, 0.95], w: 0.03, h: 0.032, top: dark, under: pale },
      { at: [0, 0.9, 0.975], w: 0.016, h: 0.018, top: dark },
    ], 7);
    for (const side of [-1, 1]) {
      b.loft([
        { at: [side * 0.062, 1.01, 0.62], w: 0.016, h: 0.042, top: back },
        { at: [side * 0.076, 1.13, 0.605], w: 0.004, h: 0.005, top: dark },
      ], 4);
    }
  });
  b.part('tail', 'body', [0, 0.74, -0.54], solid(() => b.loft([
    { at: [0, 0.74, -0.52], w: 0.035, h: 0.035, top: back },
    { at: [0, 0.65, -0.68], w: 0.06, h: 0.06, top: back, under: coat },
    { at: [0, 0.52, -0.82], w: 0.055, h: 0.055, top: coat },
    { at: [0, 0.4, -0.92], w: 0.01, h: 0.01, top: dark },
  ], 6)));
  const legs = (name: string, z: number, top: number, knee: number, thick: number, bend: number) => {
    for (const [side, x] of [['L', 0.085], ['R', -0.085]] as const) {
      const plan = { name: `${name}${side}`, x, z, top, knee, thick, back: bend, upper: coat, lower: sock, foot: dark };
      if (which === 'body') leg(b, plan);
      else {
        b.part(plan.name, null, [x, top, z], () => {});
        b.part(`${plan.name}Low`, plan.name, [x, knee, z - bend], () => {});
      }
    }
  };
  legs('fore', 0.28, 0.58, 0.31, 0.055, 0.01);
  legs('hind', -0.42, 0.62, 0.35, 0.064, 0.085);
});

/** The kinds made here. The hazmat man comes from a file (hazmatShape.ts). */
export type BuiltKind = Exclude<NightKind, 'hazmat'>;

/** What the horde wears, more kinds of it than the few at night: hundreds are seen at once. */
const HORDE_CLOTHES: readonly Clothes[] = [
  { skin: 0x84917a, shirt: 0x5b6874, trousers: 0x2d3038, hair: 0x27221d, shoe: 0x17161a },
  { skin: 0x9a9c86, shirt: 0x7d5a35, trousers: 0x3c4250, hair: 0x6a6258, shoe: 0x33261d },
  { skin: 0x71836f, shirt: 0x9a988c, trousers: 0x262523, hair: 0x15130f, shoe: 0x1f1d1c },
  { skin: 0x8b8f7c, shirt: 0x6b2e28, trousers: 0x34363c, hair: 0x3a2a1c, shoe: 0x201c1a },
  { skin: 0x7c8a78, shirt: 0x3f5138, trousers: 0x4a4234, hair: 0x1c1916, shoe: 0x2b241f },
  { skin: 0x93957f, shirt: 0x2f3a52, trousers: 0x5a5548, hair: 0x7b7166, shoe: 0x191919 },
  { skin: 0x6f7d6e, shirt: 0x8c7d4e, trousers: 0x2a2f2b, hair: 0x221d19, shoe: 0x3a2c20 },
  { skin: 0x888c80, shirt: 0x54505a, trousers: 0x3a3030, hair: 0x4b3b2c, shoe: 0x151417 },
];

/** One zombie as a shape, and its colours in each set of clothes: what the horde is baked from
 * (horde/hordeBake.ts). `lean` for those further off. */
export function buildHordeZombie(lean: boolean): { shape: NightShape; coats: Float32Array[] } {
  const dressed = HORDE_CLOTHES.map((clothes) => buildZombie(clothes, lean));
  return { shape: dressed[0], coats: dressed.map(({ body }) => body.colors) };
}

/** Each kind's shapes: the zombies' differ in their clothes alone, picked by the enemy's id. */
export const buildNightShapes = (): Record<BuiltKind, NightShape[]> => ({
  zombie: [
    buildZombie({ skin: 0x84917a, shirt: 0x5b6874, trousers: 0x2d3038, hair: 0x27221d, shoe: 0x17161a }),
    buildZombie({ skin: 0x9a9c86, shirt: 0x7d5a35, trousers: 0x3c4250, hair: 0x6a6258, shoe: 0x33261d }),
    buildZombie({ skin: 0x71836f, shirt: 0x9a988c, trousers: 0x262523, hair: 0x15130f, shoe: 0x1f1d1c }),
  ],
  stalker: [buildStalker()],
  wolf: [buildWolf()],
});

export interface NightPoseInput {
  /** What it is doing, for the pace of it: m/s wanted, 0 standing. */
  speed: number;
  /** Metres walked. */
  walked: number;
  clock: number;
  /** Tells two apart, so they do not move as one. */
  id: number;
  /** After the walker, moving or at arm's length. */
  coming: boolean;
  /** 0 to 1 and back over a blow. */
  strike: number;
}

/** Metres of ground a full stride covers, at a walk and at a run. */
const STRIDE = { zombie: [1, 1.5], stalker: [1.9, 3.2], wolf: [0.95, 2.6] } as const;

export function poseNight(kind: BuiltKind, shape: AnimalShape, input: NightPoseInput, out: AnimalPose): AnimalPose {
  const { speed, walked, id, strike } = input;
  const clock = input.clock + id * 1.7;
  const [walk, run] = STRIDE[kind];
  const running = speed > (kind === 'zombie' ? 2 : 4);
  const stride = walked / (running ? run : walk) + id * 0.31;
  if (kind === 'wolf') {
    return poseGroundAnimal(shape, 'fox', {
      speed, stride, graze: speed > 0 ? 0.15 : 0, look: speed > 0 ? 0 : Math.sin(Math.floor(clock * 0.5) * 2.4) * 0.8, clock, buck: false,
    }, out);
  }
  const turn = stride * Math.PI * 2;
  const moving = speed > 0 ? 1 : 0;
  const sway = Math.sin(clock * 1.4);
  const zombie = kind === 'zombie';
  out.pitch = 0;
  out.roll = zombie ? Math.sin(turn) * 0.09 * moving + sway * 0.03 : 0;
  out.lift = -(zombie ? 0.03 : running ? 0.12 : 0.07) + Math.abs(Math.sin(turn)) * 0.03 * moving;
  const swing = zombie ? (running ? 0.5 : 0.36) : running ? 0.95 : 0.5;
  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const s = name.includes('L') && !name.includes('RL') ? 1 : -1;
    const phase = turn + (s > 0 ? 0 : Math.PI);
    if (name === 'body') {
      joint.pitch = zombie ? 0.2 + sway * 0.03 + strike * 0.15 : running ? 0.6 : 0.3 + Math.sin(clock * 0.9) * 0.02;
      joint.yaw = Math.sin(turn) * 0.12 * moving;
    } else if (name === 'head') {
      joint.pitch = zombie ? -0.12 : running ? -0.55 : -0.22;
      // A zombie's hangs over to one side; a stalker's tips slowly over as it watches.
      joint.roll = zombie ? (id % 2 ? 0.35 : -0.28) + sway * 0.08 : Math.sin(clock * 0.45) * 0.4 * (1 - moving);
    } else if (name.startsWith('leg')) {
      // The dead drag the right foot: it swings half as far and hardly bends.
      const lame = zombie && s < 0;
      if (name.endsWith('Low')) joint.pitch = 0.12 + moving * Math.max(0, Math.cos(phase)) * (lame ? 0.15 : zombie ? 0.6 : 1.1);
      else joint.pitch = -0.1 - moving * Math.sin(phase) * swing * (lame ? 0.55 : 1);
    } else if (name.startsWith('arm')) {
      const low = name.endsWith('Low');
      if (zombie) {
        const reach = s > 0 ? 1.45 : 1.1;
        joint.pitch = low ? -0.25 - Math.sin(clock * 1.9 + s) * 0.12 : -reach - Math.sin(clock * 1.1 + s * 1.3) * 0.12 - strike * 0.4;
        joint.yaw = low ? 0 : -s * 0.1;
      } else if (running) {
        joint.pitch = low ? -0.9 + strike * 0.7 : -1.5 - Math.sin(phase) * 0.35 - strike * 0.6;
        joint.roll = low ? 0 : s * 0.25;
      } else {
        joint.pitch = low ? -0.55 : -0.1 + Math.sin(phase) * 0.3 * moving + Math.sin(clock * 0.8 + s) * 0.04;
        joint.roll = low ? -s * 0.1 : s * 0.2;
      }
    }
  });
  return out;
}
