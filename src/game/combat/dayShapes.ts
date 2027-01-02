/**
 * The human office rat, the power walker, and the pathetic huge man baby as procedural
 * jointed shapes (AnimalShape), drawn in nightModels.ts's single batched mesh for zero
 * extra draw calls.
 *
 * Metres, y up, facing +z, their left at +x. Lower radial segment counts (5-6 sides)
 * pair with flatShading on the shared mesh so facets read cleanly like the concept art.
 */
import { createBuilder, type AnimalShape, type Builder } from '@/game/wildlife/animalShapes';
import type { AnimalPose } from '@/game/wildlife/animalPose';
import type { DayKind } from './dayMinds';
import type { EnemyMood } from './nightMinds';
import type { NightPoseInput, NightShape } from './nightShapes';

const EYE_SIDES = 4;

type Which = 'body' | 'eyes';

function eyes(b: Builder, aside: number, y: number, z: number, size: number, colour: number): void {
  for (const side of [-1, 1]) {
    b.loft([
      { at: [side * aside, y, z - size], w: size, h: size, top: colour },
      { at: [side * aside, y, z + size * 0.4], w: size * 0.7, h: size * 0.6, top: colour },
    ], EYE_SIDES);
  }
}

function make(build: (b: Builder, which: Which, solid: (draw: () => void) => () => void) => void): NightShape {
  const one = (which: Which) => {
    const b = createBuilder();
    build(b, which, (draw) => (which === 'body' ? draw : () => {}));
    return b.done();
  };
  return { body: one('body'), eyes: one('eyes') };
}

/** Human office rat: rumpled blazer, lanyard, paper coffee cup, and stack of spreadsheets. */
const buildOfficeRat = (jacket: number, trousers: number) => make((b, which, solid) => {
  const skin = 0xd6bfa8;
  const shirt = 0xe5e0d4;
  const tie = 0x5c6066;
  const lanyard = 0x3a6fa8;
  const hair = 0x5b4a3c;
  const shoe = 0x453528;

  b.part('body', null, [0, 0.9, 0], solid(() => {
    // Neck + tired collar.
    b.loft([
      { at: [0, 1.52, 0.02], w: 0.055, h: 0.055, top: skin },
      { at: [0, 1.4, 0], w: 0.075, h: 0.07, top: shirt },
    ], 6);
    // Ill-fitting blazer torso with blue lanyard/ID badge colour block on front.
    b.loft([
      { at: [0, 1.44, 0], w: 0.19, h: 0.11, top: jacket },
      { at: [0, 1.32, 0.01], w: 0.2, h: 0.13, top: lanyard, under: jacket },
      { at: [0, 1.18, 0.02], w: 0.185, h: 0.135, top: shirt, under: jacket },
      { at: [0, 1.02, 0.01], w: 0.18, h: 0.125, top: tie, under: jacket },
      { at: [0, 0.86, 0], w: 0.19, h: 0.13, top: jacket },
    ], 6);
    b.loft([
      { at: [0, 0.92, 0], w: 0.16, h: 0.11, top: trousers },
      { at: [0, 0.78, 0], w: 0.165, h: 0.11, top: trousers },
    ], 6);
  }));

  b.part('head', 'body', [0, 1.48, 0.02], () => {
    if (which === 'eyes') { eyes(b, 0.036, 1.63, 0.112, 0.012, 0xc9c6b4); return; }
    b.loft([
      { at: [0, 1.74, 0], w: 0.06, h: 0.065, top: skin, under: hair },
      { at: [0, 1.69, 0.008], w: 0.088, h: 0.105, top: skin, under: hair },
      { at: [0, 1.63, 0.012], w: 0.086, h: 0.106, top: 0xb59c87, under: hair },
      { at: [0, 1.56, 0.018], w: 0.072, h: 0.092, top: skin },
      { at: [0, 1.5, 0.024], w: 0.045, h: 0.062, top: skin },
    ], 6);
  });

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.22;
    b.part(`arm${side}`, 'body', [x, 1.38, 0], solid(() => b.loft([
      { at: [x - s * 0.02, 1.42, 0], w: 0.055, h: 0.06, top: jacket },
      { at: [x, 1.24, 0], w: 0.048, h: 0.052, top: jacket },
      { at: [x + s * 0.01, 1.1, 0], w: 0.042, h: 0.046, top: jacket },
    ], 5)));
    b.part(`arm${side}Low`, `arm${side}`, [x + s * 0.01, 1.1, 0], solid(() => {
      b.loft([
        { at: [x + s * 0.01, 1.12, 0], w: 0.042, h: 0.046, top: jacket },
        { at: [x + s * 0.01, 0.9, 0.01], w: 0.032, h: 0.034, top: shirt },
        { at: [x + s * 0.01, 0.8, 0.02], w: 0.026, h: 0.034, top: skin },
      ], 5);
      if (s < 0) {
        // Lukewarm paper coffee cup with sleeve and lid in right hand.
        b.loft([
          { at: [x - 0.01, 0.88, 0.09], w: 0.042, h: 0.042, top: 0xedeae2 },
          { at: [x - 0.01, 0.82, 0.09], w: 0.038, h: 0.038, top: 0xb6956c },
          { at: [x - 0.01, 0.74, 0.09], w: 0.03, h: 0.03, top: 0xe6e1d6 },
        ], 6);
      } else {
        // Stack of printed spreadsheets under left arm/hand.
        b.loft([
          { at: [x + 0.02, 0.86, 0.08], w: 0.025, h: 0.14, top: 0xf0eee6 },
          { at: [x + 0.02, 0.66, 0.08], w: 0.025, h: 0.14, top: 0xdad7cc },
        ], 4);
      }
    }));
  }

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.092;
    b.part(`leg${side}`, null, [x, 0.86, 0], solid(() => b.loft([
      { at: [x, 0.88, 0], w: 0.08, h: 0.09, top: trousers },
      { at: [x, 0.45, 0], w: 0.06, h: 0.065, top: trousers },
    ], 6)));
    b.part(`leg${side}Low`, `leg${side}`, [x, 0.45, 0], solid(() => {
      b.loft([
        { at: [x, 0.47, 0], w: 0.058, h: 0.064, top: trousers },
        { at: [x, 0.1, 0], w: 0.045, h: 0.05, top: trousers },
        { at: [x, 0.02, 0.04], w: 0.05, h: 0.11, top: shoe },
      ], 6);
    }));
  }
});

/** Power walker: loud neon windbreaker, sport visor, dark tights, and twin silver trekking poles. */
const buildPowerWalker = (primary: number, accent: number) => make((b, which, solid) => {
  const skin = 0xd9b08c;
  const tights = 0x262930;
  const hair = 0xd4be84;
  const pole = 0xc8cfd6;
  const grip = 0x1c1e22;

  b.part('body', null, [0, 0.94, 0], solid(() => {
    b.loft([
      { at: [0, 1.54, 0.01], w: 0.052, h: 0.052, top: skin },
      { at: [0, 1.44, 0], w: 0.195, h: 0.11, top: accent },
      { at: [0, 1.3, 0.01], w: 0.21, h: 0.125, top: primary, under: accent },
      { at: [0, 1.12, 0.01], w: 0.17, h: 0.115, top: primary },
      { at: [0, 0.94, 0], w: 0.165, h: 0.11, top: accent },
    ], 6);
    b.loft([
      { at: [0, 0.95, 0], w: 0.15, h: 0.1, top: tights },
      { at: [0, 0.8, 0], w: 0.155, h: 0.1, top: tights },
    ], 6);
  }));

  b.part('head', 'body', [0, 1.52, 0.01], () => {
    if (which === 'eyes') { eyes(b, 0.036, 1.67, 0.11, 0.015, 0x222933); return; }
    b.loft([
      { at: [0, 1.78, 0], w: 0.06, h: 0.07, top: hair },
      { at: [0, 1.73, 0.02], w: 0.095, h: 0.11, top: primary, under: hair },
      { at: [0, 1.68, 0.015], w: 0.085, h: 0.1, top: skin, under: hair },
      { at: [0, 1.58, 0.02], w: 0.07, h: 0.09, top: skin },
      { at: [0, 1.53, 0.025], w: 0.044, h: 0.06, top: skin },
    ], 6);
    // Protruding sport visor brim.
    b.loft([
      { at: [0, 1.725, 0.09], w: 0.085, h: 0.018, top: primary },
      { at: [0, 1.715, 0.18], w: 0.072, h: 0.012, top: accent },
    ], 4);
  });

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.22;
    b.part(`arm${side}`, 'body', [x, 1.42, 0], solid(() => b.loft([
      { at: [x - s * 0.01, 1.45, 0], w: 0.055, h: 0.058, top: accent },
      { at: [x, 1.27, 0], w: 0.046, h: 0.05, top: primary },
      { at: [x + s * 0.01, 1.12, 0], w: 0.04, h: 0.044, top: primary },
    ], 5)));
    b.part(`arm${side}Low`, `arm${side}`, [x + s * 0.01, 1.12, 0], solid(() => {
      b.loft([
        { at: [x + s * 0.01, 1.14, 0], w: 0.04, h: 0.044, top: primary },
        { at: [x + s * 0.01, 0.92, 0.01], w: 0.03, h: 0.034, top: primary },
        { at: [x + s * 0.01, 0.82, 0.02], w: 0.026, h: 0.032, top: skin },
      ], 5);
      // Long silver trekking pole gripped in each hand, extending downward-forward.
      b.loft([
        { at: [x + s * 0.015, 0.9, 0.06], w: 0.018, h: 0.018, top: grip },
        { at: [x + s * 0.015, 0.78, 0.08], w: 0.015, h: 0.015, top: grip },
        { at: [x + s * 0.03, -0.05, 0.34], w: 0.01, h: 0.01, top: pole },
        { at: [x + s * 0.032, -0.12, 0.36], w: 0.006, h: 0.006, top: grip },
      ], 4);
    }));
  }

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.09;
    b.part(`leg${side}`, null, [x, 0.9, 0], solid(() => b.loft([
      { at: [x, 0.92, 0], w: 0.076, h: 0.086, top: tights },
      { at: [x, 0.47, 0], w: 0.054, h: 0.06, top: tights },
    ], 6)));
    b.part(`leg${side}Low`, `leg${side}`, [x, 0.47, 0], solid(() => b.loft([
      { at: [x, 0.49, 0], w: 0.052, h: 0.058, top: tights },
      { at: [x, 0.1, 0], w: 0.038, h: 0.044, top: tights },
      { at: [x, 0.025, 0.045], w: 0.055, h: 0.12, top: primary, under: 0xe6e8ec },
    ], 6)));
  }
});

/** Pathetic, Huge Man Baby (4.8 m boss): stained small tee, sagging diaper, balding stubbly
 * tear-streaked head in a crooked knit beanie, wielding a ripped-up striped bollard. */
const buildManBaby = () => make((b, which, solid) => {
  const skin = 0xdfb296;
  const rosy = 0xd8887c;
  const stubble = 0x9b7e6d;
  const tee = 0xc8bfa8;
  const stain = 0x8f7a58;
  const diaper = 0xebe8df;
  const beanie = 0x6b604e;
  const bollardYellow = 0xe8bc28;
  const bollardDark = 0x24262b;

  b.part('body', null, [0, 2.05, 0], solid(() => {
    // Broad barrel torso: stretched stained t-shirt over exposed flabby belly + sagging diaper.
    b.loft([
      { at: [0, 3.62, 0.02], w: 0.34, h: 0.32, top: skin },
      { at: [0, 3.45, 0], w: 0.88, h: 0.56, top: tee },
      { at: [0, 3.05, 0.08], w: 0.94, h: 0.66, top: stain, under: tee },
      { at: [0, 2.68, 0.14], w: 0.98, h: 0.72, top: skin },
      { at: [0, 2.28, 0.12], w: 1.02, h: 0.74, top: skin },
      { at: [0, 2.02, 0.06], w: 1.04, h: 0.72, top: diaper },
      { at: [0, 1.56, 0.02], w: 0.92, h: 0.66, top: diaper },
      { at: [0, 1.24, 0], w: 0.56, h: 0.46, top: 0xd9d4c8 },
    ], 7);
  }));

  b.part('head', 'body', [0, 3.6, 0.04], () => {
    if (which === 'eyes') { eyes(b, 0.17, 4.18, 0.5, 0.055, 0x8ad4ff); return; }
    // Oversized round balding head with rosy tear-streaked cheeks and dark stubble chin.
    b.loft([
      { at: [0, 4.62, -0.02], w: 0.34, h: 0.36, top: beanie },
      { at: [0.06, 4.46, -0.02], w: 0.48, h: 0.5, top: beanie },
      { at: [0, 4.3, 0.04], w: 0.54, h: 0.56, top: skin, under: 0x5c4636 },
      { at: [0, 4.1, 0.08], w: 0.56, h: 0.58, top: rosy, under: skin },
      { at: [0, 3.86, 0.08], w: 0.5, h: 0.54, top: stubble, under: skin },
      { at: [0, 3.66, 0.04], w: 0.34, h: 0.38, top: stubble },
    ], 7);
    // Crooked knit beanie pom on top.
    b.loft([
      { at: [0.1, 4.82, -0.05], w: 0.14, h: 0.14, top: 0x7e725e },
      { at: [0.08, 4.6, -0.03], w: 0.24, h: 0.24, top: beanie },
    ], 5);
  });

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.96;
    b.part(`arm${side}`, 'body', [x, 3.36, 0], solid(() => b.loft([
      { at: [x - s * 0.08, 3.45, 0], w: 0.26, h: 0.28, top: tee },
      { at: [x, 3.05, 0], w: 0.24, h: 0.26, top: tee },
      { at: [x + s * 0.04, 2.65, 0], w: 0.22, h: 0.24, top: skin },
    ], 6)));
    b.part(`arm${side}Low`, `arm${side}`, [x + s * 0.04, 2.65, 0], solid(() => {
      b.loft([
        { at: [x + s * 0.04, 2.68, 0], w: 0.22, h: 0.24, top: skin },
        { at: [x + s * 0.06, 2.08, 0.06], w: 0.18, h: 0.2, top: skin },
        { at: [x + s * 0.06, 1.84, 0.12], w: 0.2, h: 0.22, top: rosy },
      ], 6);
      if (s < 0) {
        // Ripped-up black-and-yellow striped Stockholm street bollard clutched like a rattle.
        b.loft([
          { at: [x - 0.06, 2.52, 0.22], w: 0.11, h: 0.11, top: bollardDark },
          { at: [x - 0.06, 2.34, 0.22], w: 0.11, h: 0.11, top: bollardYellow },
          { at: [x - 0.06, 2.16, 0.22], w: 0.11, h: 0.11, top: bollardDark },
          { at: [x - 0.06, 1.98, 0.22], w: 0.11, h: 0.11, top: bollardYellow },
          { at: [x - 0.06, 1.72, 0.22], w: 0.12, h: 0.12, top: bollardDark },
          { at: [x - 0.06, 1.56, 0.22], w: 0.22, h: 0.22, top: 0x565a60 },
        ], 6);
      }
    }));
  }

  for (const [side, s] of [['L', 1], ['R', -1]] as const) {
    const x = s * 0.44;
    b.part(`leg${side}`, null, [x, 1.55, 0], solid(() => b.loft([
      { at: [x, 1.58, 0], w: 0.34, h: 0.36, top: skin },
      { at: [x, 0.85, 0], w: 0.28, h: 0.3, top: skin },
    ], 6)));
    b.part(`leg${side}Low`, `leg${side}`, [x, 0.85, 0], solid(() => b.loft([
      { at: [x, 0.88, 0], w: 0.27, h: 0.29, top: skin },
      { at: [x, 0.2, 0], w: 0.23, h: 0.25, top: skin },
      { at: [x, 0.06, 0.16], w: 0.26, h: 0.42, top: rosy, under: skin },
    ], 6)));
  }
});

export function buildDayShapes(): Record<DayKind, NightShape[]> {
  return {
    office_rat: [buildOfficeRat(0x9e9585, 0x4b4e54), buildOfficeRat(0x7c8087, 0x3b3e45)],
    power_walker: [buildPowerWalker(0xb8e62e, 0xd9388a), buildPowerWalker(0x28d6e6, 0xf27d24)],
    man_baby: [buildManBaby()],
  };
}

export interface DayPoseInput extends NightPoseInput {
  mood: EnemyMood;
}

const STRIDE: Readonly<Record<DayKind, readonly [number, number]>> = {
  office_rat: [1.1, 1.7],
  power_walker: [1.4, 2.1],
  man_baby: [2.4, 3.8],
};

export function poseDay(kind: DayKind, shape: AnimalShape, input: DayPoseInput, out: AnimalPose): AnimalPose {
  const { speed, walked, id, strike, mood } = input;
  const clock = input.clock + id * 1.7;
  const [walk, run] = STRIDE[kind];
  const running = speed > (kind === 'office_rat' ? 2.4 : kind === 'power_walker' ? 4 : 3.5);
  const turn = (walked / (running ? run : walk) + id * 0.31) * Math.PI * 2;
  const moving = speed > 0 ? 1 : 0;

  out.pitch = 0;
  out.roll = 0;
  out.lift = 0;

  if (kind === 'office_rat') {
    const stunned = mood === 'stunned';
    out.roll = Math.sin(turn) * 0.04 * moving;
    out.lift = -0.02 + Math.abs(Math.sin(turn)) * 0.02 * moving;
    shape.parts.forEach(({ name }, k) => {
      const joint = out.joints[k];
      joint.pitch = joint.yaw = joint.roll = 0;
      joint.scale = 1;
      const s = name.includes('L') && !name.includes('RL') ? 1 : -1;
      const phase = turn + (s > 0 ? 0 : Math.PI);
      if (name === 'body') {
        joint.pitch = stunned ? -0.22 : 0.18 + Math.sin(clock * 1.1) * 0.02;
      } else if (name === 'head') {
        joint.pitch = stunned ? -0.15 : 0.1 + Math.sin(clock * 2.4) * 0.05;
      } else if (name.startsWith('leg')) {
        if (name.endsWith('Low')) joint.pitch = 0.08 + moving * Math.max(0, Math.cos(phase)) * 0.45;
        else joint.pitch = -0.06 - moving * Math.sin(phase) * 0.4;
      } else if (name.startsWith('arm')) {
        const low = name.endsWith('Low');
        if (s < 0) {
          // Holds coffee cup level in front.
          joint.pitch = low ? -0.95 : -0.35 + Math.sin(clock * 1.5) * 0.05;
        } else {
          // Clutches spreadsheets; gestures slightly while droning.
          joint.pitch = low ? -0.75 : -0.45 - (mood === 'hunt' ? Math.sin(clock * 3.2) * 0.16 : 0);
        }
      }
    });
    return out;
  }

  if (kind === 'power_walker') {
    out.roll = Math.sin(turn) * 0.05 * moving;
    out.lift = Math.abs(Math.sin(turn)) * 0.04 * moving;
    const swing = running ? 0.85 : 0.6;
    shape.parts.forEach(({ name }, k) => {
      const joint = out.joints[k];
      joint.pitch = joint.yaw = joint.roll = 0;
      joint.scale = 1;
      const s = name.includes('L') && !name.includes('RL') ? 1 : -1;
      const phase = turn + (s > 0 ? 0 : Math.PI);
      if (name === 'body') {
        joint.pitch = running ? 0.24 : 0.12;
        joint.yaw = Math.sin(turn) * 0.16 * moving;
      } else if (name === 'head') {
        joint.pitch = running ? -0.18 : -0.08;
      } else if (name.startsWith('leg')) {
        if (name.endsWith('Low')) joint.pitch = 0.1 + moving * Math.max(0, Math.cos(phase)) * 0.75;
        else joint.pitch = -0.08 - moving * Math.sin(phase) * swing;
      } else if (name.startsWith('arm')) {
        const low = name.endsWith('Low');
        if (strike > 0) {
          // Double-pole forward jab.
          joint.pitch = low ? -0.4 : -1.35 * strike;
        } else {
          joint.pitch = low ? -0.35 : -0.25 + Math.sin(phase) * swing * moving;
        }
      }
    });
    return out;
  }

  // Pathetic, Huge Man Baby poses.
  const stomping = mood === 'stomp';
  const wailing = mood === 'wail';
  const crawling = mood === 'rush';
  const stunned = mood === 'stunned';

  out.roll = wailing ? Math.sin(clock * 9) * 0.12 : Math.sin(turn) * 0.08 * moving;
  out.lift = stunned ? -0.45 : crawling ? -0.55 : Math.abs(Math.sin(turn)) * 0.08 * moving;
  const swing = crawling ? 0.95 : 0.48;

  shape.parts.forEach(({ name }, k) => {
    const joint = out.joints[k];
    joint.pitch = joint.yaw = joint.roll = 0;
    joint.scale = 1;
    const s = name.includes('L') && !name.includes('RL') ? 1 : -1;
    const phase = turn + (s > 0 ? 0 : Math.PI);
    if (name === 'body') {
      joint.pitch = crawling ? 0.72 : stomping ? -0.18 : wailing ? -0.25 : stunned ? 0.35 : 0.08;
    } else if (name === 'head') {
      joint.pitch = wailing ? -0.45 + Math.sin(clock * 14) * 0.1 : stunned ? 0.42 : crawling ? -0.55 : 0.04;
      joint.roll = wailing ? Math.sin(clock * 11) * 0.25 : 0;
    } else if (name.startsWith('leg')) {
      if (stomping && s > 0) {
        // High foot lift telegraph before the shockwave stomp.
        joint.pitch = name.endsWith('Low') ? 0.9 : -1.15;
      } else if (name.endsWith('Low')) {
        joint.pitch = 0.1 + moving * Math.max(0, Math.cos(phase)) * (crawling ? 0.9 : 0.5);
      } else {
        joint.pitch = -0.08 - moving * Math.sin(phase) * swing;
      }
    } else if (name.startsWith('arm')) {
      const low = name.endsWith('Low');
      if (wailing) {
        joint.pitch = low ? -0.4 : -1.2 + Math.sin(clock * 12 + s) * 0.4;
        joint.roll = low ? 0 : s * 0.55;
      } else if (crawling) {
        joint.pitch = low ? -0.35 : -1.15 + Math.sin(phase) * 0.65;
      } else if (s < 0) {
        // Right arm holds and slams the bollard.
        joint.pitch = low ? -0.35 : -0.6 - strike * 1.45 + Math.sin(clock * 2) * 0.08;
      } else {
        joint.pitch = low ? -0.3 : -0.2 + Math.sin(phase) * 0.4 * moving;
      }
    }
  });
  return out;
}
