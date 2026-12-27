/**
 * The opening film's shot list: what the camera does over the bus ride until WAKE UP.
 *
 * The cinematic director cuts between three set-ups at random, which suits a ride being
 * watched, but the opening is always the same ride, so it is storyboarded. The shots go round
 * in order, and one is called by the road instead: as the bus nears the sign, the film cuts
 * to it, the camera rises slowly from the verge to "point of no return", and the bus comes
 * from behind it and drives past.
 *
 * Mounted shots are given in the bus's own frame and held rigidly there, as if clamped to
 * it; planted ones stand still in the world and pan. A shot whose view is blocked when its
 * turn comes is passed over for the next, and one that becomes hidden is cut short.
 *
 * Pure, like the director: the runtime supplies the subject, the clock and the samplers.
 */
import * as THREE from 'three';

import { fovForAspect } from './cameraSettings';
import { smootherstep } from './cameraRig';
import {
  SCREENED_CUT_MS, SCREENED_MIN_SHOT_MS, sightlineClear, viewClear, type CinematicInput, type CinematicShot,
} from './cinematicDirector';

export type FilmShotKind = 'sign' | 'wheel' | 'oncoming' | 'overhead' | 'nose' | 'roof' | 'kerb' | 'rise' | 'orbit';

/** Where the opening's sign stands, and the way the road runs past it. */
export interface FilmSign {
  x: number;
  z: number;
  heading: number;
}

export interface FilmInput extends CinematicInput {
  sign: FilmSign | null;
  aspect: number;
}

/** A point in the bus's frame: toward the middle of the road, up, and forward. */
type Mount = readonly [roadward: number, up: number, forward: number];

interface MountedShot {
  seconds: number;
  fov: number;
  /** Camera and target, from the start of the shot to its end. */
  from: Mount;
  to: Mount;
  lookFrom: Mount;
  lookTo: Mount;
}

// The bus is 3 m wide, 3.8 m tall and 12.3 m long, its nose 6.2 m ahead of its middle. The
// other lane is on the roadward side, so a camera close to the ground stays over asphalt.
// Most look a little past the bus, which leaves it beside WAKE UP rather than behind it.
const MOUNTED: Record<Exclude<FilmShotKind, 'sign' | 'oncoming' | 'kerb'>, MountedShot> = {
  /** Down by the front wheel, creeping up on it, the road running out ahead. */
  wheel: { seconds: 7, fov: 52, from: [3.7, 0.7, -3.4], to: [3.2, 0.8, 0.4], lookFrom: [2.5, 0.95, 3.3], lookTo: [2.3, 1, 5.5] },
  /** Straight down from above the crowns, drawing away. */
  overhead: { seconds: 9, fov: 44, from: [2, 22, -5], to: [6, 32, 0], lookFrom: [4, 0, 1], lookTo: [6, 0, 5] },
  /** Backing away ahead of the bus, low, its headlights in the lens. */
  nose: { seconds: 8, fov: 42, from: [2.2, 1, 12], to: [3.2, 1.2, 17], lookFrom: [2, 1.9, 5], lookTo: [2.8, 1.8, 5] },
  /** On the roof, over the front edge at the road coming in. */
  roof: { seconds: 7, fov: 60, from: [0.4, 4.7, -4.5], to: [0, 5, -1.5], lookFrom: [0, 3.1, 14], lookTo: [0, 2.6, 16] },
  /** From behind the tail lamps up over the roof, until the road ahead is in sight. */
  rise: { seconds: 11, fov: 52, from: [2.4, 1.2, -12], to: [1, 12, -20], lookFrom: [2.4, 1.9, -4], lookTo: [2.6, 1, 14] },
  /** Round the front corner on the other side of the road. */
  orbit: { seconds: 9, fov: 46, from: [8, 1.4, 2], to: [3, 3.4, 15], lookFrom: [0, 2, 4], lookTo: [1.8, 1.8, 4] },
};

interface PlantedShot {
  fov: number;
  /** Metres from the bus's lane, positive toward the middle of the road. */
  roadward: number;
  height: number;
  /** Seconds of travel ahead of the bus it is planted at. */
  lead: number;
  /** Metres past the plant at which it is over. */
  past: number;
}

const PLANTED: Record<'oncoming' | 'kerb', PlantedShot> = {
  /** Low at the far edge of the road, on a long lens: headlights first, then the whole bus. */
  oncoming: { fov: 28, roadward: 4, height: 0.75, lead: 5, past: 5 },
  /** Standing on the kerb as it goes by. */
  kerb: { fov: 46, roadward: -4.5, height: 1.5, lead: 3, past: 24 },
};
const PLANT_MIN_LEAD = 20;
const PLANT_MAX_MS = 11_000;

/** The shots in the order they go round; the sign's is not among them (SIGN_RUN_UP). */
export const FILM_ORDER: readonly FilmShotKind[] = [
  'rise', 'wheel', 'oncoming', 'overhead', 'nose', 'roof', 'kerb', 'orbit',
];

/** Metres the bus has left to the sign when the film cuts to it: nine and a half seconds at
 * its cruise, which is the jib and a moment more. */
export const SIGN_RUN_UP = 118;
/** Nearer than this to that cut, ms at the bus's speed, a shot that is over is held for it
 * rather than followed by one that would only flash by. The bus is still gathering speed
 * there, so it takes less than this. */
const SIGN_HOLD_MS = 7_000;

/** The sign shot. Metres the camera stands before the sign, and from the bus's lane: near
 * enough the road for the bus to brush past it. */
const SIGN_BACK = 6;
const SIGN_ASIDE = 3.1;
export const SIGN_FOV = 50;
/** From the lane to the sign's middle; its near corner is then clear of a 6 m street. */
export const SIGN_LANE_OFFSET = 3.9;
/** Half the plate, and air beside it, that must be in the frame. */
const SIGN_HALF_WIDTH = 1.5;
/** How far off the middle of the frame the sign is held, leaving the road for the bus and
 * the middle of the screen for WAKE UP. */
const SIGN_OFF_CENTRE = 2.5;
/** The jib: seconds before it starts and that it takes. */
const JIB_DELAY = 0.4;
const JIB_SECONDS = 8;
const JIB_CAMERA = [0.65, 2.1] as const;
/** Looking into the verge at first, with the plate out of the top of the frame. */
const JIB_LOOK = [-1.6, 1.95] as const;
/** Where it ends when the frame has no room beside the sign: the plate stands above WAKE UP
 * instead of next to it. */
const JIB_LOOK_UPRIGHT = 0.75;
const SIGN_DONE_PAST = 26;
const SIGN_MAX_MS = 26_000;

export interface OpeningFilmState {
  /** Index into FILM_ORDER; -1 before the film. */
  index: number;
  kind: FilmShotKind;
  startMs: number;
  durationMs: number;
  /** Whether it had a clear view when it was chosen; only such a shot is cut for losing it. */
  startedClear: boolean;
  hiddenSinceMs: number | null;
  /** The sign has had its shot. */
  signShown: boolean;
  /** A planted shot's camera, and the road beside it. */
  plant: THREE.Vector3;
  roadX: number;
  roadZ: number;
  roadHeading: number;
}

export function createOpeningFilm(): OpeningFilmState {
  return {
    index: -1, kind: 'wheel', startMs: 0, durationMs: 0, startedClear: true, hiddenSinceMs: null, signShown: false,
    plant: new THREE.Vector3(), roadX: 0, roadZ: 0, roadHeading: 0,
  };
}

const position = new THREE.Vector3();
const lookAt = new THREE.Vector3();

/** The bus's middle, at the height of its windows. */
function busMiddle(input: FilmInput, out: THREE.Vector3): THREE.Vector3 {
  return out.copy(input.position).setY(input.position.y + input.rig.targetUp);
}

/** Along the road's own left, (cos h, -sin h): `metres` toward the middle of the road. */
const roadwardOf = (input: FilmInput, metres: number) => -input.kerbSide * metres;

function mounted(input: FilmInput, from: Mount, to: Mount, t: number, out: THREE.Vector3): THREE.Vector3 {
  const left = roadwardOf(input, THREE.MathUtils.lerp(from[0], to[0], t));
  const up = THREE.MathUtils.lerp(from[1], to[1], t);
  const forward = THREE.MathUtils.lerp(from[2], to[2], t);
  const sin = Math.sin(input.heading);
  const cos = Math.cos(input.heading);
  return out.set(
    input.position.x + left * cos + forward * sin,
    input.position.y + up,
    input.position.z - left * sin + forward * cos,
  );
}

/** Past the plant along the road there, metres; negative while the bus is still coming. */
function pastPlant(state: OpeningFilmState, input: FilmInput): number {
  return (input.position.x - state.roadX) * Math.sin(state.roadHeading)
    + (input.position.z - state.roadZ) * Math.cos(state.roadHeading);
}

function plant(state: OpeningFilmState, input: FilmInput, shot: PlantedShot): boolean {
  const lead = Math.max(PLANT_MIN_LEAD, input.speed * shot.lead);
  const ahead = input.route?.(lead) ?? null;
  if (!ahead || input.cast === null) return false;
  const left = roadwardOf(input, shot.roadward);
  const x = ahead.x + Math.cos(ahead.heading) * left;
  const z = ahead.z - Math.sin(ahead.heading) * left;
  if (input.isWater(x, z)) return false;
  state.roadX = ahead.x;
  state.roadZ = ahead.z;
  state.roadHeading = ahead.heading;
  state.plant.set(x, input.groundHeightAt(x, z) + shot.height, z);
  return viewClear(input, state.plant, busMiddle(input, lookAt));
}

/** How far to the side of the frame's middle the sign can stand and still be all in it:
 * on an upright phone there is hardly room beside it. */
function signOffCentre(aspect: number): number {
  const halfWidth = Math.tan((fovForAspect(SIGN_FOV, aspect) * Math.PI) / 360) * aspect * SIGN_BACK;
  return THREE.MathUtils.clamp(halfWidth - SIGN_HALF_WIDTH, 0, SIGN_OFF_CENTRE);
}

function placeSign(state: OpeningFilmState, input: FilmInput, sign: FilmSign): void {
  const t = smootherstep(THREE.MathUtils.clamp(((input.nowMs - state.startMs) / 1000 - JIB_DELAY) / JIB_SECONDS, 0, 1));
  const sin = Math.sin(sign.heading);
  const cos = Math.cos(sign.heading);
  const ground = input.groundHeightAt(sign.x, sign.z);
  const aside = roadwardOf(input, SIGN_LANE_OFFSET - SIGN_ASIDE);
  const x = sign.x - sin * SIGN_BACK + cos * aside;
  const z = sign.z - cos * SIGN_BACK - sin * aside;
  position.set(x, Math.max(ground, input.groundHeightAt(x, z)) + THREE.MathUtils.lerp(JIB_CAMERA[0], JIB_CAMERA[1], t), z);
  const beside = signOffCentre(input.aspect);
  const off = roadwardOf(input, beside);
  const end = beside < SIGN_HALF_WIDTH ? JIB_LOOK_UPRIGHT : JIB_LOOK[1];
  lookAt.set(sign.x + cos * off, ground + THREE.MathUtils.lerp(JIB_LOOK[0], end, t), sign.z - sin * off);
}

/** Sets `position` and `lookAt` for the shot on screen, and returns its lens. */
function placeShot(state: OpeningFilmState, input: FilmInput): number {
  const { kind } = state;
  if (kind === 'sign') {
    placeSign(state, input, input.sign!);
    return SIGN_FOV;
  }
  if (kind === 'oncoming' || kind === 'kerb') {
    position.copy(state.plant);
    busMiddle(input, lookAt);
    return PLANTED[kind].fov;
  }
  const shot = MOUNTED[kind];
  // Eased at both ends would stop dead before the cut; a steady move is still moving.
  // Past its length it is being held for the sign, and goes on as it was going.
  const t = Math.max(0, (input.nowMs - state.startMs) / state.durationMs);
  mounted(input, shot.from, shot.to, t, position);
  mounted(input, shot.lookFrom, shot.lookTo, t, lookAt);
  return shot.fov;
}

/** Sets the shot up, and says whether it can be taken here. */
function setUp(state: OpeningFilmState, input: FilmInput, kind: FilmShotKind): boolean {
  state.kind = kind;
  state.startMs = input.nowMs;
  state.hiddenSinceMs = null;
  if (kind === 'sign') {
    state.durationMs = SIGN_MAX_MS;
    state.roadX = input.sign!.x;
    state.roadZ = input.sign!.z;
    state.roadHeading = input.sign!.heading;
    return true;
  }
  if (kind === 'oncoming' || kind === 'kerb') {
    state.durationMs = PLANT_MAX_MS;
    return plant(state, input, PLANTED[kind]);
  }
  state.durationMs = MOUNTED[kind].seconds * 1000;
  placeShot(state, input);
  return viewClear(input, position, lookAt);
}

function nextShot(state: OpeningFilmState, input: FilmInput): void {
  for (let tried = 0; tried < FILM_ORDER.length; tried += 1) {
    state.index = (state.index + 1) % FILM_ORDER.length;
    state.startedClear = setUp(state, input, FILM_ORDER[state.index]);
    if (state.startedClear) return;
  }
  // Every one is blocked (deep in a wood): close beside the bus there is the least in the way.
  state.index = FILM_ORDER.indexOf('wheel');
  setUp(state, input, 'wheel');
  state.startedClear = false;
}

/** Metres to the cut to the sign, or Infinity when there is none to come. */
function toSignShot(state: OpeningFilmState, input: FilmInput): number {
  if (!input.sign || state.signShown) return Infinity;
  const { x, z, heading } = input.sign;
  return (x - input.position.x) * Math.sin(heading) + (z - input.position.z) * Math.cos(heading) - SIGN_RUN_UP;
}

/** So near the cut to the sign that another shot before it would only flash by. */
function signIsNear(state: OpeningFilmState, input: FilmInput): boolean {
  return toSignShot(state, input) <= (input.speed * SIGN_HOLD_MS) / 1000;
}

function done(state: OpeningFilmState, input: FilmInput): boolean {
  if (input.nowMs - state.startMs >= state.durationMs) return !signIsNear(state, input);
  if (state.kind === 'sign') return pastPlant(state, input) > SIGN_DONE_PAST;
  if (state.kind === 'oncoming' || state.kind === 'kerb') return pastPlant(state, input) > PLANTED[state.kind].past;
  return false;
}

/** True once the bus has been out of sight for more than a moment. */
function lost(state: OpeningFilmState, input: FilmInput): boolean {
  if (!state.startedClear || state.kind === 'sign') return false;
  const planted = state.kind === 'oncoming' || state.kind === 'kerb';
  // A planted shot is passed by trees all the time, and that is how it reads as standing
  // there; only a wall ends it.
  const clear = planted
    ? input.cast === null || sightlineClear(input.cast, position, lookAt)
    : viewClear(input, position, lookAt);
  if (clear) {
    state.hiddenSinceMs = null;
    return false;
  }
  state.hiddenSinceMs ??= input.nowMs;
  return !signIsNear(state, input) && input.nowMs - state.hiddenSinceMs >= SCREENED_CUT_MS && input.nowMs - state.startMs >= SCREENED_MIN_SHOT_MS;
}

/** This frame of the film, written to `out`. Call every frame it is on screen. */
export function directOpeningFilm(state: OpeningFilmState, input: FilmInput, out: CinematicShot): CinematicShot {
  let cut = false;
  if (state.index >= 0 && toSignShot(state, input) <= 0) {
    state.signShown = true;
    state.startedClear = setUp(state, input, 'sign');
    cut = true;
  } else if (state.index < 0 || done(state, input)) {
    nextShot(state, input);
    cut = true;
  }
  let fov = placeShot(state, input);
  if (!cut && lost(state, input)) {
    nextShot(state, input);
    fov = placeShot(state, input);
    cut = true;
  }
  out.kind = state.kind;
  out.fov = fov;
  out.cut = cut;
  out.planted = state.kind === 'sign' || state.kind === 'oncoming' || state.kind === 'kerb';
  out.exact = true;
  out.placement.position.copy(position);
  out.placement.lookAt.copy(lookAt);
  return out;
}
