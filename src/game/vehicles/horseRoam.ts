/**
 * What a horse with nobody on it does with itself: stands and grazes a while, wanders to
 * another patch, now and then trots or canters off for the fun of it, waits when somebody
 * walks up, and bolts from a car or a shot.
 *
 * It is a rider of sorts: it hands back the same input a player's would be (gait, turn,
 * jump), and horseBody.ts moves the horse by it, so a loose horse gathers speed, minds walls
 * and refuses deep water as a ridden one does. Pure, with every choice drawn from the
 * horse's own seed.
 */
import { horseChance } from './horseCoats';
import type { HorseGait, HorseInput, HorseState } from './horseBody';

interface Point { x: number; z: number }

export interface HorseRoam {
  seed: number;
  /** The middle of its ground, and how far from it it strays, metres. */
  home: Point;
  range: number;
  mood: 'stand' | 'go' | 'bolt';
  /** Seconds left of standing, or before it gives up on getting there. */
  left: number;
  target: Point | null;
  gait: HorseGait;
  /** Choices made so far: the salt of the next. */
  choices: number;
  /** Seconds it has been held up on the way. */
  held: number;
  /** Seconds until it leaps on the way, or null. */
  leap: number | null;
}

export interface RoamSurroundings {
  /** Open ground a horse would go to. */
  open(x: number, z: number): boolean;
  /** Somebody on foot. */
  person: Point | null;
  /** A car, a shot: what it runs from, if there is anything. */
  threat: Point | null;
}

/** Somebody nearer than this has its attention, metres: it stands to be walked up to. */
export const HORSE_NOTICE_DISTANCE = 8;
/** How long it stands before wandering on, seconds: least and most. */
const STAND = [3, 11] as const;
const BOLT_SECONDS = 4.5;

export function createHorseRoam(seed: number, home: Point, range: number): HorseRoam {
  return {
    seed, home: { x: home.x, z: home.z }, range, mood: 'stand', left: horseChance(seed, 100) * STAND[1],
    target: null, gait: 'stand', choices: 0, held: 0, leap: null,
  };
}

const STANDING: HorseInput = { gait: 'stand', turn: 0 };
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

function draw(roam: HorseRoam): number {
  roam.choices += 1;
  return horseChance(roam.seed, 100 + roam.choices);
}

function stand(roam: HorseRoam): void {
  roam.mood = 'stand';
  roam.gait = 'stand';
  roam.target = null;
  roam.leap = null;
  roam.left = STAND[0] + draw(roam) * (STAND[1] - STAND[0]);
}

function setOff(roam: HorseRoam, gait: HorseGait, target: Point): void {
  roam.target = target;
  roam.gait = gait;
  roam.held = 0;
}

/** Open ground all the way there, sampled: a road between two meadows is not crossed. */
function clearTo(from: Point, to: Point, open: RoamSurroundings['open']): boolean {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 5);
  for (let step = 1; step <= steps; step += 1) {
    if (!open(from.x + ((to.x - from.x) * step) / steps, from.z + ((to.z - from.z) * step) / steps)) return false;
  }
  return true;
}

function wander(roam: HorseRoam, state: HorseState, open: RoamSurroundings['open']): void {
  const whim = draw(roam);
  const [gait, near, far]: [HorseGait, number, number] = whim < 0.66 ? ['walk', 5, 16] : whim < 0.86 ? ['trot', 12, 26]
    : whim < 0.95 ? ['canter', 20, 40] : ['gallop', 28, 50];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const angle = draw(roam) * Math.PI * 2;
    const distance = near + draw(roam) * (far - near);
    const target = { x: state.x + Math.sin(angle) * distance, z: state.z + Math.cos(angle) * distance };
    if (Math.hypot(target.x - roam.home.x, target.z - roam.home.z) > roam.range || !clearTo(state, target, open)) continue;
    setOff(roam, gait, target);
    roam.mood = 'go';
    roam.left = 25;
    // One canter in two has a leap in it, over nothing at all.
    roam.leap = (gait === 'canter' || gait === 'gallop') && draw(roam) < 0.5 ? 1.2 + draw(roam) : null;
    return;
  }
  stand(roam);
  // Strayed too far to find its way in one go (it bolted, or was ridden off): home, then.
  if (Math.hypot(state.x - roam.home.x, state.z - roam.home.z) > roam.range) roam.home = { x: state.x, z: state.z };
}

function bolt(roam: HorseRoam, state: HorseState, threat: Point, open: RoamSurroundings['open']): void {
  const away = Math.atan2(state.x - threat.x, state.z - threat.z) + (draw(roam) - 0.5) * 0.7;
  roam.mood = 'bolt';
  roam.left = BOLT_SECONDS;
  roam.leap = draw(roam) < 0.35 ? 0.8 : null;
  // Straight away from it if the ground is open there, or as near to that as it is.
  for (const aside of [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8]) {
    for (const distance of [45, 22]) {
      const target = { x: state.x + Math.sin(away + aside) * distance, z: state.z + Math.cos(away + aside) * distance };
      if (!clearTo(state, target, open)) continue;
      setOff(roam, 'gallop', target);
      return;
    }
  }
  setOff(roam, 'canter', { x: state.x + Math.sin(away) * 10, z: state.z + Math.cos(away) * 10 });
}

export function stepRoam(roam: HorseRoam, state: HorseState, dt: number, around: RoamSurroundings): HorseInput {
  if (around.threat && roam.mood !== 'bolt') bolt(roam, state, around.threat, around.open);
  if (roam.mood !== 'bolt' && around.person
    && Math.hypot(around.person.x - state.x, around.person.z - state.z) < HORSE_NOTICE_DISTANCE) {
    stand(roam);
    return STANDING;
  }
  roam.left -= dt;
  if (roam.mood === 'stand') {
    if (roam.left <= 0) wander(roam, state, around.open);
    return STANDING;
  }
  const target = roam.target;
  if (!target || roam.left <= 0) {
    stand(roam);
    return STANDING;
  }
  const dx = target.x - state.x;
  const dz = target.z - state.z;
  // Far enough short to pull up in.
  if (Math.hypot(dx, dz) < 1.2 + state.speed * state.speed * 0.045) {
    stand(roam);
    return STANDING;
  }
  roam.held = state.speed < 0.4 ? roam.held + dt : 0;
  if (roam.held > 1.5) {
    stand(roam);
    return STANDING;
  }
  const off = wrap(Math.atan2(dx, dz) - state.heading);
  // Comes round at a walk before it goes off at anything faster, unless it is running away.
  const gait = Math.abs(off) > 0.9 ? (roam.mood === 'bolt' ? 'trot' : 'walk') : roam.gait;
  let jump = false;
  if (roam.leap !== null && gait === roam.gait) {
    roam.leap -= dt;
    if (roam.leap <= 0) {
      jump = true;
      roam.leap = null;
    }
  }
  return { gait, turn: Math.max(-1, Math.min(1, off * 2.2)), jump };
}
