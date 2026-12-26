/**
 * What the wild animals do, a step at a time: pure, with every choice drawn from the
 * animal's own seed. Deer graze, look up and bound off; a fox trots about on its own errands;
 * gulls sit, circle and come down again.
 */
import { horseChance as chance } from '@/game/vehicles/horseCoats';
import type { GullSpot, WildSpot } from './wildlifeSites';

interface Point { x: number; z: number }

/** Who or what the animals mind, and how much noise it makes. */
export interface Danger extends Point {
  /** Metres a second. */
  speed: number;
  /** In a car or the bus, which is heard further off. */
  loud: boolean;
}

export type GroundMood = 'rest' | 'watch' | 'go' | 'flee';

export interface GroundAnimal {
  kind: 'deer' | 'fox';
  key: string;
  seed: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  mood: GroundMood;
  /** Seconds left of the mood. */
  left: number;
  target: Point | null;
  pace: number;
  home: Point;
  /** Seconds it will not look up again: somebody standing still is got used to. */
  calm: number;
  /** Strides taken, for the legs. */
  stride: number;
  choices: number;
}

/** Everything that sets the two apart. Speeds in m/s, distances in metres. */
export const GROUND_TRAITS = {
  deer: { walk: 1.1, trot: 3.6, run: 12, notice: 42, shy: 15, range: 26, rest: [6, 18], strideWalk: 1.0, strideRun: 3.4 },
  fox: { walk: 1.3, trot: 3.2, run: 10, notice: 26, shy: 10, range: 60, rest: [1.5, 5], strideWalk: 0.62, strideRun: 1.9 },
} as const;

export interface GroundSurroundings {
  /** Where it goes of its own will, and what it can run over when it must. */
  open(x: number, z: number): boolean;
  passable(x: number, z: number): boolean;
  /** Trees to run to. */
  cover(x: number, z: number): boolean;
  danger: Danger | null;
  /** A shot, wherever it was heard from. */
  shot: Point | null;
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export function createGroundAnimal(kind: 'deer' | 'fox', spot: WildSpot): GroundAnimal {
  return {
    kind, key: spot.key, seed: spot.seed, x: spot.x, z: spot.z, heading: chance(spot.seed, 90) * Math.PI * 2, speed: 0,
    mood: 'rest', left: chance(spot.seed, 91) * GROUND_TRAITS[kind].rest[1], target: null, pace: 0,
    home: { x: spot.x, z: spot.z }, calm: 0, stride: 0, choices: 0,
  };
}

function draw(animal: { seed: number; choices: number }): number {
  animal.choices += 1;
  return chance(animal.seed, 100 + animal.choices);
}

/** How near `danger` may come before it runs: a runner or a car is heard further off. */
export function shyDistance(kind: 'deer' | 'fox' | 'gull', danger: Danger): number {
  const base = kind === 'gull' ? 7 : GROUND_TRAITS[kind].shy;
  return base * (danger.loud ? 1.3 : 1) + danger.speed * (danger.loud ? 0.8 : 1);
}

function rest(animal: GroundAnimal): void {
  const [least, most] = GROUND_TRAITS[animal.kind].rest;
  animal.mood = 'rest';
  animal.target = null;
  animal.left = least + draw(animal) * (most - least);
}

function clearTo(from: Point, to: Point, test: (x: number, z: number) => boolean): boolean {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.z - from.z) / 3);
  for (let step = 1; step <= steps; step += 1) {
    if (!test(from.x + ((to.x - from.x) * step) / steps, from.z + ((to.z - from.z) * step) / steps)) return false;
  }
  return true;
}

function flee(animal: GroundAnimal, from: Point, around: GroundSurroundings): void {
  const away = Math.atan2(animal.x - from.x, animal.z - from.z);
  let best: Point | null = null;
  let score = -Infinity;
  for (const aside of [0, 0.5, -0.5, 1, -1, 1.5, -1.5]) {
    for (const distance of [40, 18]) {
      const target = { x: animal.x + Math.sin(away + aside) * distance, z: animal.z + Math.cos(away + aside) * distance };
      if (!clearTo(animal, target, around.passable)) continue;
      const worth = distance - Math.abs(aside) * 14 + (around.cover(target.x, target.z) ? 22 : 0) + draw(animal) * 4;
      if (worth > score) { score = worth; best = target; }
      break;
    }
  }
  animal.mood = 'flee';
  animal.left = 7;
  // Cornered, it runs the way it has room to, past whoever is there if it comes to that.
  animal.target = best ?? { x: animal.x + Math.sin(away + Math.PI / 2) * 6, z: animal.z + Math.cos(away + Math.PI / 2) * 6 };
  animal.pace = GROUND_TRAITS[animal.kind].run;
}

function wander(animal: GroundAnimal, around: GroundSurroundings): void {
  const traits = GROUND_TRAITS[animal.kind];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const angle = draw(animal) * Math.PI * 2;
    const distance = animal.kind === 'deer' ? 2 + draw(animal) * 9 : 10 + draw(animal) * 26;
    const target = { x: animal.x + Math.sin(angle) * distance, z: animal.z + Math.cos(angle) * distance };
    if (Math.hypot(target.x - animal.home.x, target.z - animal.home.z) > traits.range || !clearTo(animal, target, around.open)) continue;
    animal.mood = 'go';
    animal.target = target;
    animal.left = 25;
    animal.pace = animal.kind === 'fox' && draw(animal) < 0.75 ? traits.trot : traits.walk;
    return;
  }
  rest(animal);
}

/** Moves it on by `dt`. The caller keeps it out of walls and on the ground. */
export function stepGroundAnimal(animal: GroundAnimal, dt: number, around: GroundSurroundings): void {
  const traits = GROUND_TRAITS[animal.kind];
  const { danger, shot } = around;
  const off = danger ? Math.hypot(danger.x - animal.x, danger.z - animal.z) : Infinity;
  animal.left -= dt;
  animal.calm -= dt;
  if (animal.mood !== 'flee') {
    if (shot) flee(animal, shot, around);
    else if (danger && off < shyDistance(animal.kind, danger)) flee(animal, danger, around);
    else if (off < traits.notice && animal.calm <= 0 && animal.mood !== 'watch') {
      animal.mood = 'watch';
      animal.target = null;
      animal.left = 4 + draw(animal) * 5;
    }
  }
  if (animal.mood === 'watch' && (animal.left <= 0 || off > traits.notice * 1.2)) {
    animal.calm = 8 + draw(animal) * 10;
    rest(animal);
  } else if (animal.mood === 'rest' && animal.left <= 0) wander(animal, around);

  const target = animal.target;
  let pace = 0;
  if (target) {
    const dx = target.x - animal.x;
    const dz = target.z - animal.z;
    const distance = Math.hypot(dx, dz);
    const fleeing = animal.mood === 'flee';
    if (distance < (fleeing ? 2.5 : 0.6) || animal.left <= 0) {
      // Far enough is well past where it took fright, or it would run and stop by turns.
      if (fleeing && danger && off < shyDistance(animal.kind, danger) * 1.7) flee(animal, danger, around);
      else if (fleeing) {
        animal.home = { x: animal.x, z: animal.z };
        animal.mood = 'watch';
        animal.target = null;
        animal.left = 5;
      } else rest(animal);
    } else {
      const turn = wrap(Math.atan2(dx, dz) - animal.heading);
      const most = (fleeing ? 6 : 2.4) * dt;
      animal.heading = wrap(animal.heading + Math.max(-most, Math.min(most, turn)));
      pace = animal.pace * (Math.abs(turn) > 1.2 ? 0.35 : 1);
    }
  }
  const gather = (pace > animal.speed ? (animal.mood === 'flee' ? 16 : 4) : 12) * dt;
  animal.speed += Math.max(-gather, Math.min(gather, pace - animal.speed));
  animal.x += Math.sin(animal.heading) * animal.speed * dt;
  animal.z += Math.cos(animal.heading) * animal.speed * dt;
  const run = Math.min(1, animal.speed / traits.run);
  animal.stride += (animal.speed * dt) / (traits.strideWalk + (traits.strideRun - traits.strideWalk) * run);
}

/** Its way is shut: it takes another. */
export function turnBack(animal: GroundAnimal, around: GroundSurroundings): void {
  if (animal.mood === 'flee') {
    const ahead = { x: animal.x + Math.sin(animal.heading) * 3, z: animal.z + Math.cos(animal.heading) * 3 };
    flee(animal, ahead, around);
  } else rest(animal);
}

export interface Gull {
  key: string;
  seed: number;
  spot: GullSpot;
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Lean into a turn to the left, radians. */
  bank: number;
  flying: boolean;
  landing: boolean;
  /** Seconds left sitting, or in the air before it looks to land. */
  left: number;
  /** Seconds until it takes off, once something has put it up. */
  scare: number | null;
  vx: number;
  vy: number;
  vz: number;
  /** How hard it is beating, 0 gliding to 1. */
  effort: number;
  /** Beats of the wing so far. */
  beat: number;
  /** Which way round it circles, and how high over the water. */
  round: 1 | -1;
  height: number;
  choices: number;
}

const GULL_SPEED = 8.5;

export function createGull(spot: GullSpot, groundY: number, night: boolean): Gull {
  const seed = spot.seed;
  const flying = !night && chance(seed, 10) < 0.45;
  const angle = chance(seed, 11) * Math.PI * 2;
  const height = 9 + chance(seed, 12) * 14;
  return {
    key: spot.key, seed, spot, flying, landing: false, scare: null,
    x: flying ? spot.home.x + Math.sin(angle) * spot.radius : spot.x,
    y: flying ? groundY + height : groundY,
    z: flying ? spot.home.z + Math.cos(angle) * spot.radius : spot.z,
    heading: angle + Math.PI / 2, bank: 0, left: 5 + chance(seed, 13) * 40, vx: 0, vy: 0, vz: 0, effort: 0,
    beat: chance(seed, 14), round: chance(seed, 15) < 0.5 ? 1 : -1, height, choices: 0,
  };
}

export interface GullSurroundings {
  /** What it sits on at its spot: the water's surface or the ground. */
  seatY: number;
  danger: Danger | null;
  shot: boolean;
  night: boolean;
}

/** Puts it up after `delay` seconds, unless it is on its way already. */
export function startleGull(gull: Gull, delay: number): void {
  if (gull.flying) gull.landing = false;
  else if (gull.scare === null || gull.scare > delay) gull.scare = delay;
}

/** Moves it on by `dt`; true on the step it is put up by something, for the rest to follow. */
export function stepGull(gull: Gull, dt: number, around: GullSurroundings): boolean {
  const { spot } = gull;
  const { danger } = around;
  const threatened = danger !== null && Math.hypot(danger.x - spot.x, danger.z - spot.z) < shyDistance('gull', danger);
  let startled = false;
  gull.left -= dt;
  if (!gull.flying) {
    gull.y = around.seatY;
    if (gull.scare === null && (threatened || around.shot)) {
      startled = true;
      gull.scare = 0;
    } else if (gull.left <= 0) {
      if (around.night) gull.left = 20 + draw(gull) * 40;
      else gull.scare ??= 0;
    }
    if (gull.scare === null || (gull.scare -= dt) > 0) return startled;
    gull.scare = null;
    gull.flying = true;
    gull.landing = false;
    gull.left = 18 + draw(gull) * 35;
    // Away from whoever put it up, or into its circle.
    const heading = danger && threatened ? Math.atan2(gull.x - danger.x, gull.z - danger.z) : Math.atan2(spot.home.x - gull.x, spot.home.z - gull.z) + (draw(gull) - 0.5);
    gull.vx = Math.sin(heading) * 3;
    gull.vz = Math.cos(heading) * 3;
    gull.vy = 2.5;
    gull.heading = heading;
    return startled;
  }
  if (gull.landing && threatened) {
    gull.landing = false;
    gull.left = 10 + draw(gull) * 15;
  } else if (!gull.landing && gull.left <= 0) {
    if (threatened) gull.left = 6;
    else gull.landing = true;
  }
  let wantX: number;
  let wantY: number;
  let wantZ: number;
  if (gull.landing) {
    const dx = spot.x - gull.x;
    const dz = spot.z - gull.z;
    const flat = Math.hypot(dx, dz);
    if (flat < 0.35 && gull.y - around.seatY < 0.35) {
      Object.assign(gull, { x: spot.x, z: spot.z, y: around.seatY, flying: false, landing: false, vx: 0, vy: 0, vz: 0, bank: 0, effort: 0, left: 15 + draw(gull) * 45 });
      return startled;
    }
    // Straight down a slope to it, slowing: at full speed it would circle its spot for good.
    const speed = Math.min(GULL_SPEED, 0.7 + flat * 0.6);
    wantX = flat > 0.01 ? (dx / flat) * Math.min(speed, flat * 2) : 0;
    wantZ = flat > 0.01 ? (dz / flat) * Math.min(speed, flat * 2) : 0;
    wantY = Math.max(-3, Math.min(2, around.seatY + flat * 0.35 - gull.y));
    if (flat < 2) wantY = Math.min(wantY, -0.5);
  } else {
    const outX = gull.x - spot.home.x;
    const outZ = gull.z - spot.home.z;
    const out = Math.hypot(outX, outZ) || 1;
    // Round the circle, eased back onto it from inside or out.
    const pull = Math.max(-1, Math.min(1, (spot.radius - out) / 8));
    const angle = Math.atan2(outX, outZ) + gull.round * (Math.PI / 2 - pull * 0.9);
    wantX = Math.sin(angle) * GULL_SPEED;
    wantZ = Math.cos(angle) * GULL_SPEED;
    wantY = Math.max(-1.5, Math.min(2.6, (around.seatY + gull.height + Math.sin(gull.left * 0.35 + gull.height) * 2.5 - gull.y) * 0.5));
  }
  const ease = 1 - Math.exp(-dt / (gull.landing ? 0.35 : 0.6));
  gull.vx += (wantX - gull.vx) * ease;
  gull.vy += (wantY - gull.vy) * ease;
  gull.vz += (wantZ - gull.vz) * ease;
  gull.x += gull.vx * dt;
  gull.y = Math.max(around.seatY, gull.y + gull.vy * dt);
  gull.z += gull.vz * dt;
  const speed = Math.hypot(gull.vx, gull.vz);
  let turning = 0;
  if (speed > 0.4) {
    turning = wrap(Math.atan2(gull.vx, gull.vz) - gull.heading) / Math.max(dt, 1e-3);
    gull.heading = Math.atan2(gull.vx, gull.vz);
  }
  gull.bank += (Math.max(-0.8, Math.min(0.8, turning * speed * 0.12)) - gull.bank) * (1 - Math.exp(-dt / 0.35));
  // Beats when it climbs, hangs or brakes, and a few beats now and then on the level.
  const spell = Math.sin(gull.left * 0.8 + gull.height * 3) > 0.45 ? 0.7 : 0;
  const effort = Math.max(spell, gull.vy > 0.5 ? 1 : 0, speed < 4 ? 1 : 0);
  gull.effort += (effort - gull.effort) * (1 - Math.exp(-dt / 0.25));
  gull.beat += dt * (2.2 + gull.effort * 1.3);
  return startled;
}
