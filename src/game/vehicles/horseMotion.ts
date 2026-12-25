/**
 * How the horse moves: which hoof is where, how the back rises and tips, and what it does
 * with its head, ears and tail, at any pace and standing still.
 *
 * Worked out rather than played back. The model came with one baked gallop, which could
 * only be scrubbed faster or slower, so a walk was a gallop in slow motion with every hoof
 * sliding. Here each gait is a row of numbers (`GAITS`): how often it strides, how long a
 * hoof stays down, and when each hoof lands. A hoof that is down travels back exactly as
 * fast as the ground does, so it does not slide, and a pace between two gaits is a row
 * between their rows, which is what makes every change of pace a transition rather than a
 * cut. horseModel.ts bends the legs to reach the hooves placed here.
 *
 * Pure: no Three.js, no clock of its own. What an unridden horse gets up to (grazing,
 * looking about) is a function of the game clock, so a pause or a dropped frame changes
 * nothing about it; only the stride and the eases need the little state in `HorseMotion`.
 */

/** The legs in the order every per-leg array here uses: left and right fore, left and
 * right hind. */
export const HORSE_LEGS = ['LF', 'RF', 'LH', 'RH'] as const;

interface Gait {
  /** Ground speed this row is for, m/s. */
  speed: number;
  /** Strides a second. */
  rate: number;
  /** Share of the stride each hoof is on the ground. */
  duty: number;
  /** When in the stride each hoof lands, 0 to 1, in HORSE_LEGS order. */
  lands: readonly [number, number, number, number];
  /** How high a hoof is carried, metres. */
  lift: number;
  /** The back's rise and fall, metres, and how many times a stride it does it. */
  bob: number;
  bobs: 1 | 2;
  /** The back's rocking, radians: a canter's, mostly. */
  rock: number;
  /** The head's nod, radians. */
  nod: number;
  /** How far the neck is carried forward and down from standing, radians. */
  reach: number;
}

/**
 * The gaits as horses do them: a walk lands its hooves one at a time, near hind first; a
 * trot in diagonal pairs with a spring between; a canter off hind, then a diagonal pair,
 * then the leading fore, and all four in the air; a gallop the same with each pair split into
 * two beats and the neck stretched out. Duty and rate are paired so that a hoof
 * is swept about 0.85 m while down, which is as far as these legs reach.
 */
export const GAITS: readonly Gait[] = [
  { speed: 1.6, rate: 1.15, duty: 0.6, lands: [0.25, 0.75, 0, 0.5], lift: 0.12, bob: 0.012, bobs: 2, rock: 0.012, nod: 0.07, reach: 0.12 },
  { speed: 4.2, rate: 1.6, duty: 0.33, lands: [0.5, 0, 0, 0.5], lift: 0.2, bob: 0.04, bobs: 2, rock: 0.008, nod: 0.02, reach: 0.02 },
  { speed: 8.5, rate: 1.95, duty: 0.2, lands: [0.55, 0.3, 0.27, 0], lift: 0.3, bob: 0.06, bobs: 1, rock: 0.075, nod: 0.1, reach: 0.22 },
  { speed: 15, rate: 2.5, duty: 0.145, lands: [0.6, 0.48, 0.12, 0], lift: 0.36, bob: 0.075, bobs: 1, rock: 0.1, nod: 0.12, reach: 0.42 },
];

/** Turning on the spot: strides a second, and how high the feet are picked up. */
const TURN_ON_SPOT_RATE = 0.95;
const TURN_ON_SPOT_LIFT = 0.09;
/** Below this the horse is standing, m/s. */
const STANDING_SPEED = 0.05;

export interface HorsePose {
  /** The body over its standing height, metres, and its tip and lean, radians: positive
   * pitch is nose down, positive roll leans to the horse's left. */
  rise: number;
  pitch: number;
  roll: number;
  /** Neck and head, radians forward and down from the way the model holds them. */
  neckLow: number;
  neckHigh: number;
  head: number;
  /** The neck and head turned aside, positive left. */
  look: number;
  /** The neck let out longer than it is carried, 0 to 1: to the grass. */
  stretch: number;
  /** Ears laid back, radians, left and right. */
  ears: [number, number];
  /** The tail's droop from straight out behind, radians, and its swing, positive left. */
  tail: number;
  tailSwing: number;
  /** Per leg: the hoof fore (+) or aft of its neutral and off the ground, metres, and
   * tipped toe down, radians. */
  legs: Array<{ reach: number; lift: number; toe: number }>;
}

export function createHorsePose(): HorsePose {
  return {
    rise: 0, pitch: 0, roll: 0, neckLow: 0, neckHigh: 0, head: 0, look: 0, stretch: 0, ears: [0, 0], tail: 0, tailSwing: 0,
    legs: HORSE_LEGS.map(() => ({ reach: 0, lift: 0, toe: 0 })),
  };
}

export interface HorseMotion {
  /** Where in its stride, 0 to 1. */
  phase: number;
  /** 0 standing square, 1 stepping: a horse pulling up puts its feet down, one that sets
   * off picks them up, neither at once. */
  stepping: number;
  speed: number;
  /** rad/s, positive left, eased. */
  turning: number;
  /** Speeding up (+) or pulling up, m/s², eased. */
  surge: number;
  /** 0 left to itself, 1 under a rider: nobody's horse grazes, a ridden one waits. */
  ridden: number;
  /** Which way it is looking at somebody, radians left, and how much. */
  watchYaw: number;
  watching: number;
  /** How far it has folded into a leap, 0 to 1, how fast it was last rising there, m/s, and
   * how much of a landing's give is left in the legs. */
  aloft: number;
  rising: number;
  landing: number;
}

export function createHorseMotion(): HorseMotion {
  return { phase: 0, stepping: 0, speed: 0, turning: 0, surge: 0, ridden: 0, watchYaw: 0, watching: 0, aloft: 0, rising: 0, landing: 0 };
}

export interface HorseMotionInput {
  /** Ground speed, m/s, and rate of turn, rad/s, positive left. */
  speed: number;
  turning: number;
  ridden: boolean;
  /** Whoever is near enough to be looked at, as an angle left of the horse's nose. */
  watch: number | null;
  /** How fast it is rising (+) or falling, m/s, off the ground; null or absent on it. */
  vy?: number | null;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => { const c = clamp01(t); return c * c * (3 - 2 * c); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const wrap01 = (t: number) => t - Math.floor(t);
/** Between two moments of the stride the short way round. */
const mixPhase = (a: number, b: number, t: number) => wrap01(a + (wrap01(b - a + 0.5) - 0.5) * t);
const ease = (from: number, to: number, tau: number, dt: number) => to + (from - to) * Math.exp(-dt / tau);

/** The gait at `speed`: a row of the table, or one between two of them. */
export function gaitAt(speed: number): Gait {
  const at = Math.max(GAITS[0].speed, Math.min(GAITS[GAITS.length - 1].speed, speed));
  let index = 0;
  while (index < GAITS.length - 2 && at > GAITS[index + 1].speed) index += 1;
  const a = GAITS[index];
  const b = GAITS[index + 1];
  const linear = (at - a.speed) / (b.speed - a.speed);
  // The footfalls change over in the middle of the range, not all the way across it: a
  // horse is at a walk or a trot, and only for a stride or so in between.
  const t = smooth((linear - 0.25) / 0.5);
  return {
    speed: at,
    // Not on the same ease: the stride has to stay as long as the leg can reach at every
    // speed on the way, and its length is speed over rate.
    rate: mix(a.rate, b.rate, linear),
    duty: mix(a.duty, b.duty, linear),
    lands: [0, 1, 2, 3].map((leg) => mixPhase(a.lands[leg], b.lands[leg], t)) as unknown as Gait['lands'],
    lift: mix(a.lift, b.lift, t),
    bob: mix(a.bob, b.bob, t),
    bobs: t < 0.5 ? a.bobs : b.bobs,
    rock: mix(a.rock, b.rock, t),
    nod: mix(a.nod, b.nod, t),
    reach: mix(a.reach, b.reach, t),
  };
}

export function stepHorseMotion(motion: HorseMotion, input: HorseMotionInput, dt: number): void {
  const moving = input.speed > STANDING_SPEED;
  const stepping = moving || Math.abs(input.turning) > 0.15;
  motion.surge = ease(motion.surge, dt > 0 ? (input.speed - motion.speed) / dt : 0, 0.18, dt);
  motion.speed = input.speed;
  motion.turning = ease(motion.turning, input.turning, 0.2, dt);
  motion.stepping = ease(motion.stepping, stepping ? 1 : 0, stepping ? 0.12 : 0.16, dt);
  motion.ridden = ease(motion.ridden, input.ridden ? 1 : 0, 0.5, dt);
  const watching = input.watch !== null && !stepping;
  motion.watching = ease(motion.watching, watching ? 1 : 0, 0.5, dt);
  if (input.watch !== null) motion.watchYaw = ease(motion.watchYaw, Math.max(-1.1, Math.min(1.1, input.watch)), 0.35, dt);
  const vy = input.vy ?? null;
  if (vy !== null) {
    motion.rising = ease(motion.rising, vy, 0.05, dt);
  } else if (motion.aloft > 0.5) motion.landing = Math.min(1, Math.max(motion.landing, -motion.rising / 5));
  motion.landing = vy === null ? ease(motion.landing, 0, 0.14, dt) : 0;
  motion.aloft = ease(motion.aloft, vy === null ? 0 : 1, vy === null ? 0.05 : 0.07, dt);
  // The last steps of pulling up are taken at the turning rate rather than frozen in the
  // air: the phase runs on until the feet are down.
  // In the air the stride waits, and is picked up from there.
  if (motion.stepping > 0.02 && vy === null) {
    const rate = moving ? Math.max(gaitAt(input.speed).rate * Math.min(1, 0.55 + input.speed / 3.5), 0.6) : TURN_ON_SPOT_RATE;
    motion.phase = wrap01(motion.phase + rate * dt);
  }
}

/** 0 to 1 from a whole number: what the horse feels like doing in that stretch of time. */
function whim(seed: number): number {
  let h = Math.imul(seed | 0, 0x27d4eb2d) ^ 0x165667b1;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** In over `edge` seconds, held, and out again over as long, across `length` seconds. */
const swell = (t: number, length: number, edge: number) => smooth(Math.min(t, length - t) / edge);
/** A quick flick `at` seconds in, `length` long. */
const flick = (t: number, at: number, length: number) => {
  const u = (t - at) / length;
  return u <= 0 || u >= 1 ? 0 : Math.sin(u * Math.PI);
};

/** How long the horse keeps at one thing when it is left to itself, seconds. */
export const IDLE_SPELL = 6;
export type HorseIdle = 'graze' | 'look' | 'shake' | 'rest' | 'toss' | 'paw' | 'nibble' | 'rear';

/** What an unridden, unwatched horse is doing at `clock`: grazing more than anything
 * else, but seldom twice running for long. */
export function horseIdleAt(clock: number): HorseIdle {
  const roll = whim(Math.floor(clock / IDLE_SPELL) * 3 + 1);
  if (roll < 0.32) return 'graze';
  if (roll < 0.46) return 'look';
  if (roll < 0.57) return 'shake';
  if (roll < 0.7) return 'toss';
  if (roll < 0.82) return 'paw';
  if (roll < 0.91) return 'nibble';
  return roll < 0.955 ? 'rear' : 'rest';
}

export function sampleHorsePose(motion: HorseMotion, clock: number, out: HorsePose): HorsePose {
  const { phase, stepping, speed } = motion;
  const gait = gaitAt(speed);
  const still = 1 - stepping;
  // A crawl swings its feet less high than a walk; turning on the spot marks time.
  const pace = clamp01(speed / GAITS[0].speed);
  const lift = Math.max(gait.lift * Math.sqrt(pace), TURN_ON_SPOT_LIFT * clamp01(Math.abs(motion.turning)));
  const rate = Math.max(gait.rate * Math.min(1, 0.55 + speed / 3.5), 0.6);
  const sweep = (speed / rate) * gait.duty;

  for (let leg = 0; leg < 4; leg += 1) {
    const target = out.legs[leg];
    const t = wrap01(phase - gait.lands[leg]);
    if (t < gait.duty) {
      const down = t / gait.duty;
      target.reach = sweep * (0.5 - down);
      target.lift = 0;
      // Rolling off its toe at the end of the push.
      target.toe = 0.5 * pace * smooth((down - 0.75) / 0.25);
    } else {
      const over = (t - gait.duty) / (1 - gait.duty);
      target.reach = sweep * (smooth(over) - 0.5);
      // Highest early, while the hoof folds up behind, and reaching out flat to land.
      target.lift = lift * Math.sin(Math.PI * Math.pow(over, 0.8));
      target.toe = pace * (0.5 * (1 - smooth(over / 0.2)) + 1.1 * Math.sin(Math.PI * clamp01(over / 0.85)) * (leg < 2 ? 1 : 0.7));
    }
    target.reach *= stepping;
    target.lift *= stepping;
    target.toe *= stepping;
  }

  const beat = phase * Math.PI * 2;
  const breath = Math.sin(clock * 1.5);
  out.rise = gait.bob * pace * stepping * Math.sin(beat * gait.bobs + (gait.bobs === 1 ? 2.2 : 0.6)) + breath * 0.004 * still;
  out.pitch = gait.rock * pace * stepping * Math.sin(beat + 0.6) - Math.max(-0.1, Math.min(0.1, motion.surge * 0.016));
  // Leaning into a turn, as a rider does: only as much as the pace asks for.
  out.roll = Math.max(-0.16, Math.min(0.16, motion.turning * speed * 0.017));

  const nod = gait.nod * pace * stepping * Math.sin(beat * gait.bobs + 1.4);
  const up = Math.max(0, -motion.surge) * 0.03;
  out.neckLow = -0.12 + gait.reach * pace * stepping + nod - Math.min(0.22, up);
  out.neckHigh = -0.08 + nod * 0.5;
  out.head = 0.1 - nod * 0.7;
  out.look = motion.turning * 0.22 + motion.watchYaw * motion.watching * still * 0.8;
  out.stretch = 0;
  out.tail = mix(1.25, 0.75 - speed * 0.055, stepping * pace);
  out.tailSwing = Math.sin(beat) * 0.12 * stepping;
  out.ears[0] = speed > 5 ? 0.35 * clamp01((speed - 5) / 2) : 0;
  out.ears[1] = out.ears[0];

  if (still > 0.01) idle(motion, clock, still * (1 - motion.aloft), out);
  if (motion.aloft > 0.001 || motion.landing > 0.001) leap(motion, out);
  return out;
}

/** Off the ground: nose up and knees folded going up, reaching for the ground coming down. */
function leap(motion: HorseMotion, out: HorsePose): void {
  const w = smooth(motion.aloft);
  // 1 on the way up, 0 on the way down, over the top in between.
  const up = smooth((motion.rising + 3) / 6);
  out.pitch = mix(out.pitch, mix(0.2, -0.26, up), w);
  out.neckLow += w * mix(-0.1, 0.22, up);
  out.head -= w * 0.12;
  out.tail = mix(out.tail, 0.15, w);
  out.legs.forEach((leg, index) => {
    const fore = index < 2;
    // The far leg of each pair trails its fellow a little, or they move as one plank.
    const late = index % 2 ? 0.07 : 0;
    const [reach, lift, toe] = fore
      ? [mix(0.42, 0.2, up) - late, mix(0.12, 0.5, up) - late, mix(0.1, 1.5, up)]
      : [mix(0.16, -0.42, up) + late, mix(0.42, 0.1, up) - late * 0.6, mix(0.9, 0.9, up)];
    leg.reach = mix(leg.reach, reach, w);
    leg.lift = mix(leg.lift, lift, w);
    leg.toe = mix(leg.toe, toe, w);
  });
  out.rise -= motion.landing * 0.13;
  out.pitch += motion.landing * 0.07;
  out.neckLow += motion.landing * 0.2;
}

/** Everything a standing horse does, laid over the standing pose by `still`. */
function idle(motion: HorseMotion, clock: number, still: number, out: HorsePose): void {
  // Flies: the tail and the ears go all day, ridden or not, each on its own beat.
  const tailSpell = Math.floor(clock / 2.6);
  const tailT = clock - tailSpell * 2.6;
  const side = whim(tailSpell * 7 + 2) < 0.5 ? 1 : -1;
  out.tailSwing += still * 0.1 * Math.sin(clock * 1.9);
  if (whim(tailSpell * 7 + 3) < 0.75) out.tailSwing += still * side * 0.85 * (flick(tailT, 0.3, 0.7) - 0.8 * flick(tailT, 0.9, 0.8));
  for (let ear = 0; ear < 2; ear += 1) {
    const spell = Math.floor(clock / 2.1 + ear * 0.43);
    const t = clock + ear * 0.43 * 2.1 - spell * 2.1;
    if (whim(spell * 5 + ear) < 0.6) out.ears[ear] += still * 0.8 * flick(t, 0.4, 0.35);
  }
  // Its weight goes from one side to the other, slowly and all the time.
  out.roll += still * 0.018 * Math.sin(clock * 0.8);

  const spell = Math.floor(clock / IDLE_SPELL);
  const t = clock - spell * IDLE_SPELL;
  const what = horseIdleAt(clock);
  // Somebody walking up has its eyes, and a rider its patience, but neither stops it from
  // fidgeting: the tosses and the pawing go on, smaller.
  const alone = still * (1 - motion.ridden);
  const free = alone * (1 - motion.watching);
  const restless = still * (1 - motion.ridden * 0.55);
  const w = free * swell(t, IDLE_SPELL, 0.9);
  if (what === 'graze') {
    const chew = Math.sin(clock * 6.4);
    // Tugs at the grass, and works its way along it.
    const tug = Math.max(0, Math.sin(clock * 2.3)) ** 6;
    out.neckLow += w * (1.38 - tug * 0.1);
    out.neckHigh += w * 0.72;
    out.head += w * (-0.75 + chew * 0.06 + tug * 0.18);
    out.stretch += w;
    out.pitch += w * 0.06;
    out.look += w * 0.36 * Math.sin(clock * 0.8 + spell);
    // One fore foot put out ahead to reach down past.
    out.legs[spell % 2].reach += w * 0.16;
  } else if (what === 'look') {
    const way = whim(spell * 11 + 5) < 0.5 ? 1 : -1;
    out.look += w * way * 0.85 * Math.sin(clamp01(t / IDLE_SPELL) * Math.PI * 2);
    out.neckLow -= w * 0.2;
    out.neckHigh -= w * 0.08;
  } else if (what === 'shake') {
    const burst = restless * swell(t - 1.4, 1.7, 0.3) * (t > 1.4 && t < 3.1 ? 1 : 0);
    out.look += burst * 0.36 * Math.sin(clock * 21);
    out.roll += burst * 0.03 * Math.sin(clock * 21 + 1);
    out.neckLow += burst * 0.32;
    out.ears[0] += burst * 0.6;
    out.ears[1] += burst * 0.6;
  } else if (what === 'toss') {
    // Nods, big ones, three or four of them.
    const burst = restless * swell(t - 0.8, 3.4, 0.5) * (t > 0.8 && t < 4.2 ? 1 : 0);
    const beat = Math.sin((t - 0.8) * 6.6);
    out.neckLow += burst * (0.16 * beat - 0.1);
    out.neckHigh += burst * 0.1 * beat;
    out.head += burst * 0.3 * Math.sin((t - 0.8) * 6.6 - 0.7);
    out.look += burst * 0.12 * Math.sin((t - 0.8) * 3.3);
  } else if (what === 'paw') {
    // One fore hoof dragged back through the grass, four times over, watching it do it.
    const burst = restless * swell(t - 0.7, 4.2, 0.45) * (t > 0.7 && t < 4.9 ? 1 : 0);
    const stroke = wrap01((t - 0.7) / 1.05);
    const over = smooth(stroke / 0.45);
    const back = smooth((stroke - 0.45) / 0.55);
    const leg = out.legs[spell % 2];
    leg.reach += burst * (0.34 * over - 0.42 * back);
    leg.lift += burst * 0.26 * Math.sin(Math.PI * clamp01(stroke / 0.5));
    leg.toe += burst * (0.9 * Math.sin(Math.PI * clamp01(stroke / 0.45)) + 0.25 * back);
    out.neckLow += burst * 0.42;
    out.head -= burst * 0.1;
    out.roll += burst * (spell % 2 ? 0.03 : -0.03);
  } else if (what === 'nibble') {
    // Round to its own flank, after an itch.
    const way = spell % 2 ? 1 : -1;
    out.look += w * way * (1.75 + 0.06 * Math.sin(clock * 9));
    out.neckLow += w * 0.42;
    out.head += w * 0.12 * Math.sin(clock * 9);
    out.roll += w * way * 0.03;
  } else if (what === 'rear') {
    // Up on its hind legs, striking out, and down with a stamp. Never under a rider, nor in
    // the face of whoever is walking up.
    const at = t - 1.6;
    if (at > 0 && at < 2) {
      const height = free * smooth(at / 0.5) * (1 - smooth((at - 1.25) / 0.5));
      out.pitch -= height * 0.72;
      out.rise += height * 0.26;
      out.neckLow += height * 0.3;
      out.head += height * 0.3;
      out.tail += height * 0.2;
      for (let leg = 0; leg < 2; leg += 1) {
        const strike = Math.sin(at * 11 + leg * 2.4);
        out.legs[leg].lift += height * (0.98 + 0.12 * strike);
        out.legs[leg].reach += height * (0.1 + 0.16 * strike);
        out.legs[leg].toe += height * 1.3;
        out.legs[2 + leg].reach += height * 0.3;
      }
    }
  }
  // A hind foot tipped up at rest and the weight off it: a ridden horse kept waiting does
  // it too, so this one is not only for the horse left to itself.
  const resting = what === 'rest' ? still * swell(t, IDLE_SPELL, 1.2) : 0;
  if (resting > 0) {
    const hind = spell % 2;
    const leg = out.legs[2 + hind];
    leg.lift += resting * 0.035;
    leg.reach += resting * 0.1;
    leg.toe += resting * 0.6;
    out.roll += resting * (hind === 0 ? -0.025 : 0.025);
    out.neckLow += resting * 0.12;
  }
}
