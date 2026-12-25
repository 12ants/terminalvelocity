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
 * then the leading fore, and all four in the air. Duty and rate are paired so that a hoof
 * is swept about 0.85 m while down, which is as far as these legs reach.
 */
export const GAITS: readonly Gait[] = [
  { speed: 1.6, rate: 1.15, duty: 0.6, lands: [0.25, 0.75, 0, 0.5], lift: 0.12, bob: 0.012, bobs: 2, rock: 0.012, nod: 0.07, reach: 0.12 },
  { speed: 4.2, rate: 1.6, duty: 0.33, lands: [0.5, 0, 0, 0.5], lift: 0.2, bob: 0.04, bobs: 2, rock: 0.008, nod: 0.02, reach: 0.02 },
  { speed: 7.5, rate: 1.85, duty: 0.21, lands: [0.55, 0.3, 0.27, 0], lift: 0.3, bob: 0.06, bobs: 1, rock: 0.075, nod: 0.1, reach: 0.22 },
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
}

export function createHorseMotion(): HorseMotion {
  return { phase: 0, stepping: 0, speed: 0, turning: 0, surge: 0, ridden: 0, watchYaw: 0, watching: 0 };
}

export interface HorseMotionInput {
  /** Ground speed, m/s, and rate of turn, rad/s, positive left. */
  speed: number;
  turning: number;
  ridden: boolean;
  /** Whoever is near enough to be looked at, as an angle left of the horse's nose. */
  watch: number | null;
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
  // The last steps of pulling up are taken at the turning rate rather than frozen in the
  // air: the phase runs on until the feet are down.
  if (motion.stepping > 0.02) {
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
export const IDLE_SPELL = 11;
export type HorseIdle = 'graze' | 'look' | 'shake' | 'rest';

/** What an unridden, unwatched horse is doing at `clock`: grazing about half the time. */
export function horseIdleAt(clock: number): HorseIdle {
  const roll = whim(Math.floor(clock / IDLE_SPELL) * 3 + 1);
  return roll < 0.5 ? 'graze' : roll < 0.7 ? 'look' : roll < 0.84 ? 'shake' : 'rest';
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

  if (still > 0.01) idle(motion, clock, still, out);
  return out;
}

/** Everything a standing horse does, laid over the standing pose by `still`. */
function idle(motion: HorseMotion, clock: number, still: number, out: HorsePose): void {
  // Flies: the tail and the ears go all day, ridden or not, each on its own beat.
  const tailSpell = Math.floor(clock / 3.7);
  const tailT = clock - tailSpell * 3.7;
  const side = whim(tailSpell * 7 + 2) < 0.5 ? 1 : -1;
  if (whim(tailSpell * 7 + 3) < 0.6) out.tailSwing += still * side * 0.6 * (flick(tailT, 0.4, 0.8) - 0.7 * flick(tailT, 1.1, 0.9));
  for (let ear = 0; ear < 2; ear += 1) {
    const spell = Math.floor(clock / 2.9 + ear * 0.43);
    const t = clock + ear * 0.43 * 2.9 - spell * 2.9;
    if (whim(spell * 5 + ear) < 0.45) out.ears[ear] += still * 0.7 * flick(t, 0.5, 0.35);
  }

  const spell = Math.floor(clock / IDLE_SPELL);
  const t = clock - spell * IDLE_SPELL;
  const what = horseIdleAt(clock);
  // Someone walking up has its attention, and a rider its patience.
  const free = still * (1 - motion.ridden) * (1 - motion.watching);
  const w = free * swell(t, IDLE_SPELL, 1.6);
  if (what === 'graze') {
    const chew = Math.sin(clock * 5.2);
    out.neckLow += w * 1.28;
    out.neckHigh += w * 0.72;
    out.head += w * (-0.75 + chew * 0.05);
    out.stretch += w;
    out.pitch += w * 0.06;
    out.look += w * 0.28 * Math.sin(clock * 0.45 + spell);
    // One fore foot put out ahead to reach down past.
    out.legs[spell % 2].reach += w * 0.16;
  } else if (what === 'look') {
    const way = whim(spell * 11 + 5) < 0.5 ? 1 : -1;
    out.look += w * way * 0.75 * Math.sin(clamp01(t / IDLE_SPELL) * Math.PI * 2);
    out.neckLow -= w * 0.14;
  } else if (what === 'shake') {
    const burst = free * swell(t - 3, 1.5, 0.35) * (t > 3 && t < 4.5 ? 1 : 0);
    out.look += burst * 0.32 * Math.sin(clock * 21);
    out.neckLow += burst * 0.3;
    out.ears[0] += burst * 0.6;
    out.ears[1] += burst * 0.6;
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
