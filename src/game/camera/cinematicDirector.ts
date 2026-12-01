/**
 * The 'cinematic' camera as a director rather than a fixed offset: it holds a shot for
 * six to ten seconds, then cuts to another, choosing between three set-ups and changing
 * lens with each.
 *
 * - flank: the old cinematic offset, tracking alongside and behind, on a normal lens.
 * - crane: a slow, rising orbit round the subject from high up, on a wide lens.
 * - pass-by: a camera planted on the roadside ahead, on a long lens, panning as the
 *   subject comes up and goes past. On the bus the plant is taken from the route
 *   itself, which is the one place the future path is known exactly.
 *
 * Before this the mode was a chase camera moved sideways: one static offset, eased like
 * every other mode, never cutting and never changing lens, on a ride that lasts minutes
 * and is mostly watched rather than driven.
 *
 * Each set-up is taken from whichever side has a clear sightline to the subject, and a
 * shot that tree crowns hide for more than a moment is cut short: a park or an avenue of
 * limes otherwise spent whole shots filming foliage.
 *
 * Pure: the frame loop supplies the subject, the clock and four samplers (ground, water,
 * buildings, tree crowns) and applies what comes back. Shot changes are keyed to elapsed
 * milliseconds and the sequence to a hash of the shot index, so the same seed gives the
 * same cut at 30 fps as at 144.
 */
import * as THREE from 'three';

import {
  smootherstep, type BoomCaster, type CameraPlacement, type CameraRig,
} from './cameraRig';

export type CinematicShotKind = 'flank' | 'crane' | 'pass-by';

const SHOT_KINDS: readonly CinematicShotKind[] = ['flank', 'crane', 'pass-by'];

/** Shortest and longest a shot is held, ms. Under six seconds the cutting is restless;
 * over ten a shot that is not working is held too long. */
export const SHOT_MIN_MS = 6_000;
export const SHOT_MAX_MS = 10_000;

/** Lens per shot, vertical degrees. The director owns the lens in this mode, so the
 * player's FOV dial and the speed kick do not apply: a long lens is half of what makes a
 * pass-by read as one. */
export const SHOT_FOV: Record<CinematicShotKind, number> = {
  flank: 40,
  crane: 50,
  'pass-by': 30,
};

/**
 * How much longer each shot is held over the opening film: nine to sixteen seconds rather
 * than six to ten. The film opens on black and takes most of ten seconds to fade in
 * (App's opening veil), and at the director's own pace its first cut came while the
 * picture was still coming up out of the dark; and a night bus watched while the rider
 * sleeps wants a slower cut than a ride the player is spectating.
 */
export const OPENING_SHOT_PACE = 1.6;

/** Lens per shot over the opening film, vertical degrees. Wider than the director's own:
 * the opening frames the bus in the city it is heading into, so the street round it is
 * the subject as much as the bus, and the lens is nearer the player's own (95) that the
 * WAKE UP hand-over arrives at, so the zoom out of it is a smaller one. */
export const OPENING_SHOT_FOV: Record<CinematicShotKind, number> = {
  flank: 62,
  crane: 68,
  'pass-by': 52,
};

/** The crane's reach as a multiple of the flank shot's (about 30m round a car), and the
 * elevation it rises through over the shot. */
const CRANE_RADIUS_SCALE = 1.28;
const CRANE_ELEVATION_FROM = THREE.MathUtils.degToRad(22);
const CRANE_ELEVATION_TO = THREE.MathUtils.degToRad(38);
/** Radians per millisecond: slow enough that the move reads as a drift across a held
 * shot rather than a turn round the subject. */
const CRANE_RATE = 0.00009;
/** Bearing off the nose the crane starts from, either side, drifting back across the
 * front. Bearings are measured from straight ahead, so anything past a right angle is
 * behind: from there the drift carried it onto the flank shot's own sightline, the same
 * picture from higher up. A full-length shot (SHOT_MAX_MS of CRANE_RATE, 0.9 rad) ends
 * just across the nose, nowhere near the flank. */
const CRANE_START_BEARING = 0.84;

/**
 * How far ahead the pass-by is planted: three and a bit seconds of travel, so the
 * subject arrives in the middle of the shot, but never so close that it is already past
 * nor so far that it is a speck (or beyond the streamed world).
 */
const PASS_BY_LEAD_SECONDS = 3.2;
const PASS_BY_MIN_LEAD = 18;
const PASS_BY_MAX_LEAD = 90;
/** How far beyond the bus's own lane the plant stands: on the pavement, not in the road. */
const PASS_BY_KERB = 4.5;
/** Sideways offset for a free body, which has no lane to measure from. */
const PASS_BY_FREE_SIDE = 7;
/** Eye height of the planted camera above the ground under it: a person on the kerb. */
const PASS_BY_HEIGHT = 1.4;
/** The shot ends once the subject is this far past the plant... */
export const PASS_BY_DONE_PAST = 20;
/** ...or after this long, which covers a subject that stopped short of it... */
const PASS_BY_MAX_MS = 9_000;
/** ...or once the subject is this far away, which covers one that turned off. */
const PASS_BY_LOST = 130;
/** A sightline counts as clear if the first building it meets is within this much of
 * the far end: a hit that close is the subject's own kerb, not something in the way. */
const SIGHTLINE_SLACK = 1;
/**
 * How long a screen (tree crowns) may hide the subject before the shot is cut short. A
 * single roadside tree sweeping across a pass-by takes a few tenths of a second and reads
 * as a deliberate wipe; a stand of them is the subject gone.
 */
export const SCREENED_CUT_MS = 800;
/** ...and never before the shot has run this long, so a cut onto a shot that is hidden
 * from its first frame does not chain into a burst of cuts. */
export const SCREENED_MIN_SHOT_MS = 1_500;

interface CinematicDirectorState {
  seed: number;
  /** Index of the current shot; -1 before the first. */
  shotIndex: number;
  kind: CinematicShotKind;
  /** What the shot is of; a new subject, or null after leaving the mode, starts a new shot. */
  subjectKey: string | null;
  startMs: number;
  durationMs: number;
  /** The crane's starting bearing (world) and direction of travel. */
  craneBearing: number;
  craneDirection: number;
  /** Which flank the flank shot is on: 1 the rig's own side, -1 its mirror. */
  flankSide: number;
  /** When the screen started hiding the subject, or null while it is in view. */
  screenedSinceMs: number | null;
  /** Whether the current shot had a clear sightline when it was chosen. */
  startedClear: boolean;
  /** The pass-by's plant, and the road point and direction it watches. */
  plant: THREE.Vector3;
  roadX: number;
  roadZ: number;
  roadHeading: number;
}

export function createCinematicDirectorState(seed = 0): CinematicDirectorState {
  return {
    seed,
    shotIndex: -1,
    kind: 'flank',
    subjectKey: null,
    startMs: 0,
    durationMs: SHOT_MIN_MS,
    craneBearing: 0,
    craneDirection: 1,
    flankSide: 1,
    screenedSinceMs: null,
    startedClear: true,
    plant: new THREE.Vector3(),
    roadX: 0,
    roadZ: 0,
    roadHeading: 0,
  };
}

/** A road point some distance ahead of the subject along its known route. */
export type RouteAhead = (ahead: number) => { x: number; z: number; heading: number } | null;

export interface CinematicInput {
  nowMs: number;
  /** Identity of what is being filmed; a change cuts to a new shot. */
  subjectKey: string;
  /** The body's ground position, its world heading and its speed in m/s. */
  position: THREE.Vector3;
  heading: number;
  speed: number;
  /** The body's rig, with the player's settings applied. */
  rig: CameraRig;
  /** The subject's route ahead, when it has one (the bus), and its lane offset from it. */
  route: RouteAhead | null;
  laneOffset: number;
  groundHeightAt: (x: number, z: number) => number;
  isWater: (x: number, z: number) => boolean;
  /** Buildings along a ray. Without one no plant can be checked, so there is no pass-by. */
  cast: BoomCaster | null;
  /** Multiplies every shot's length (OPENING_SHOT_PACE over the opening); 1 when absent. */
  shotPace?: number;
  /**
   * Things along a ray that hide the subject without being walls: tree crowns. They never
   * pull the boom in (a camera tucked under every canopy in a park would be worse), but a
   * set-up is taken from the side they are not on, and a shot they hide is cut short.
   */
  screen: BoomCaster | null;
}

export interface CinematicShot {
  kind: CinematicShotKind;
  placement: CameraPlacement;
  fov: number;
  /** True on the first frame of a shot: the camera jumps there rather than easing. */
  cut: boolean;
  /** True when the position is fixed in the world, so it must not be eased or pulled in. */
  planted: boolean;
}

export function createCinematicShot(): CinematicShot {
  return {
    kind: 'flank',
    placement: { position: new THREE.Vector3(), lookAt: new THREE.Vector3() },
    fov: SHOT_FOV.flank,
    cut: false,
    planted: false,
  };
}

/** A 32-bit integer hash (lowbias32), so the shot sequence is fixed by the seed but
 * reads as unplanned. */
function hash(seed: number, index: number): number {
  let x = (Math.imul(index + 1, 0x9e3779b1) ^ seed) >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d);
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b);
  x ^= x >>> 16;
  return x >>> 0;
}

/** The kind of shot `index` is, never the same as the one before it: a cut to the same
 * set-up is a jump cut. */
export function shotKindAt(seed: number, index: number, previous: CinematicShotKind | null): CinematicShotKind {
  const kind = SHOT_KINDS[hash(seed, index) % SHOT_KINDS.length];
  return kind === previous ? SHOT_KINDS[(SHOT_KINDS.indexOf(kind) + 1) % SHOT_KINDS.length] : kind;
}

/** How long shot `index` is held, ms, within [SHOT_MIN_MS, SHOT_MAX_MS]. */
export function shotDurationAt(seed: number, index: number): number {
  return SHOT_MIN_MS + (hash(seed ^ 0x5bd1e995, index) % (SHOT_MAX_MS - SHOT_MIN_MS + 1));
}

const lookAtScratch = new THREE.Vector3();
const sightScratch = new THREE.Vector3();
const candidateScratch = new THREE.Vector3();

function sightlineClear(cast: BoomCaster, from: THREE.Vector3, to: THREE.Vector3): boolean {
  const direction = sightScratch.copy(to).sub(from);
  const length = direction.length();
  if (length < 1e-6) return true;
  const hit = cast(from, direction.divideScalar(length), length);
  return hit === null || hit >= length - SIGHTLINE_SLACK;
}

/** Clear of walls and of screens alike: what a set-up is chosen by. */
function viewClear(input: CinematicInput, from: THREE.Vector3, to: THREE.Vector3): boolean {
  return (input.cast === null || sightlineClear(input.cast, from, to))
    && (input.screen === null || sightlineClear(input.screen, from, to));
}

/** The flank shot's camera: the rig's cinematic offset, on `side` (1 or -1) of the body. */
function flankPosition(input: CinematicInput, side: number, out: THREE.Vector3): THREE.Vector3 {
  const { rig, position, heading } = input;
  const across = rig.cinematicSide * side;
  // Forward is (sin h, cos h) and the rig's side vector (cos h, -sin h), as in
  // resolveCameraPlacement, which this mirrors without allocating.
  return out.set(
    position.x - Math.sin(heading) * rig.cinematicBack + Math.cos(heading) * across,
    position.y + rig.cinematicUp,
    position.z - Math.cos(heading) * rig.cinematicBack - Math.sin(heading) * across,
  );
}

/** The crane's camera `elapsed` ms into a shot of `durationMs`. */
function cranePosition(
  state: CinematicDirectorState, input: CinematicInput, lookAt: THREE.Vector3, elapsed: number, out: THREE.Vector3,
): THREE.Vector3 {
  const progress = THREE.MathUtils.clamp(elapsed / state.durationMs, 0, 1);
  const elevation = THREE.MathUtils.lerp(CRANE_ELEVATION_FROM, CRANE_ELEVATION_TO, smootherstep(progress));
  const radius = Math.hypot(input.rig.cinematicBack, input.rig.cinematicSide) * CRANE_RADIUS_SCALE;
  // A world bearing fixed at the cut, so the subject turning does not swing the crane.
  const bearing = state.craneBearing + state.craneDirection * elapsed * CRANE_RATE;
  const reach = radius * Math.cos(elevation);
  return out.set(
    input.position.x + Math.sin(bearing) * reach,
    lookAt.y + radius * Math.sin(elevation),
    input.position.z + Math.cos(bearing) * reach,
  );
}

/** Plants the pass-by for the subject as it is now, or returns false if there is no
 * clear, dry spot to plant it on. */
function plantPassBy(state: CinematicDirectorState, input: CinematicInput, lookAt: THREE.Vector3): boolean {
  if (input.cast === null) return false;
  const lead = THREE.MathUtils.clamp(input.speed * PASS_BY_LEAD_SECONDS, PASS_BY_MIN_LEAD, PASS_BY_MAX_LEAD);
  const ahead = input.route?.(lead) ?? null;
  // Out past the bus's lane to its kerb, whichever side of the centreline that is.
  const side = ahead ? input.laneOffset + Math.sign(input.laneOffset) * PASS_BY_KERB : PASS_BY_FREE_SIDE;
  state.roadX = ahead ? ahead.x : input.position.x + Math.sin(input.heading) * lead;
  state.roadZ = ahead ? ahead.z : input.position.z + Math.cos(input.heading) * lead;
  state.roadHeading = ahead ? ahead.heading : input.heading;
  // Along (cos h, -sin h): the same side the bus's lane is offset to (see busGeometry's
  // lane offset), so the plant is on its kerb rather than across the oncoming lane.
  const x = state.roadX + Math.cos(state.roadHeading) * side;
  const z = state.roadZ - Math.sin(state.roadHeading) * side;
  if (input.isWater(x, z)) return false;
  state.plant.set(x, input.groundHeightAt(x, z) + PASS_BY_HEIGHT, z);
  return viewClear(input, state.plant, lookAt);
}

function passByDone(state: CinematicDirectorState, input: CinematicInput, lookAt: THREE.Vector3): boolean {
  const dx = input.position.x - state.roadX;
  const dz = input.position.z - state.roadZ;
  if (dx * Math.sin(state.roadHeading) + dz * Math.cos(state.roadHeading) > PASS_BY_DONE_PAST) return true;
  if (state.plant.distanceTo(input.position) > PASS_BY_LOST) return true;
  // A building corner come between them: cut rather than hold a shot of a wall.
  return input.cast !== null && !sightlineClear(input.cast, state.plant, lookAt);
}

function startShot(state: CinematicDirectorState, input: CinematicInput, lookAt: THREE.Vector3, startMs: number): void {
  const previous = state.shotIndex < 0 ? null : state.kind;
  state.shotIndex += 1;
  state.startMs = startMs;
  state.screenedSinceMs = null;
  state.durationMs = shotDurationAt(state.seed, state.shotIndex) * (input.shotPace ?? 1);
  let kind = shotKindAt(state.seed, state.shotIndex, previous);
  if (kind === 'pass-by' && !plantPassBy(state, input, lookAt)) {
    // Nowhere to stand: the flank always works, unless that is what is on screen now.
    kind = previous === 'flank' ? 'crane' : 'flank';
  }
  // Set-ups are taken from the clear side when there is one. Only a shot that started
  // clear is ever cut short for being screened: one chosen with every side hidden would
  // only be traded for another the same, a burst of cuts through a wood.
  state.startedClear = true;
  if (kind === 'flank') {
    state.flankSide = 1;
    if (!viewClear(input, flankPosition(input, 1, candidateScratch), lookAt)) {
      if (viewClear(input, flankPosition(input, -1, candidateScratch), lookAt)) {
        state.flankSide = -1;
      } else if (previous !== 'crane') {
        // Hidden from both flanks (a road through a wood): the crane sees over the canopy.
        kind = 'crane';
      } else if (plantPassBy(state, input, lookAt)) {
        // Fresh off the crane, the kerb is the one set-up left.
        kind = 'pass-by';
      } else {
        state.startedClear = false;
      }
    }
  }
  if (kind === 'crane') {
    const turn = hash(state.seed ^ 0x27d4eb2f, state.shotIndex) & 1 ? 1 : -1;
    state.craneDirection = -turn;
    state.craneBearing = input.heading + turn * CRANE_START_BEARING;
    if (!viewClear(input, cranePosition(state, input, lookAt, 0, candidateScratch), lookAt)) {
      state.craneDirection = turn;
      state.craneBearing = input.heading - turn * CRANE_START_BEARING;
      state.startedClear = viewClear(input, cranePosition(state, input, lookAt, 0, candidateScratch), lookAt);
    }
  }
  state.kind = kind;
  if (kind === 'pass-by') state.durationMs = Math.min(state.durationMs, PASS_BY_MAX_MS * (input.shotPace ?? 1));
}

function placeShot(state: CinematicDirectorState, input: CinematicInput, lookAt: THREE.Vector3, out: CinematicShot): void {
  out.kind = state.kind;
  out.fov = SHOT_FOV[state.kind];
  out.planted = state.kind === 'pass-by';
  out.placement.lookAt.copy(lookAt);
  switch (state.kind) {
    case 'pass-by':
      out.placement.position.copy(state.plant);
      break;
    case 'crane':
      cranePosition(state, input, lookAt, input.nowMs - state.startMs, out.placement.position);
      break;
    default:
      flankPosition(input, state.flankSide, out.placement.position);
  }
}

/**
 * This frame's shot, written to `out`. Call every frame the mode is active; set
 * `state.subjectKey` to null when it is not, so coming back starts on a fresh cut.
 */
export function directCinematicShot(
  state: CinematicDirectorState,
  input: CinematicInput,
  out: CinematicShot,
): CinematicShot {
  const lookAt = lookAtScratch.copy(input.position).setY(input.position.y + input.rig.targetUp);
  let cut = false;
  if (state.subjectKey !== input.subjectKey || state.shotIndex < 0) {
    state.subjectKey = input.subjectKey;
    startShot(state, input, lookAt, input.nowMs);
    cut = true;
  } else if (input.nowMs - state.startMs >= state.durationMs) {
    // Timed from when the shot was due to end, not from the frame that noticed: starting
    // from the frame carried up to a frame's lateness into every later shot, so the cuts
    // drifted apart at different frame rates. Unless the frame is so late (a stall, a
    // hidden tab) that keeping the schedule would cut again at once.
    const due = state.startMs + state.durationMs;
    startShot(state, input, lookAt, input.nowMs - due < SHOT_MIN_MS ? due : input.nowMs);
    cut = true;
  } else if (state.kind === 'pass-by' && passByDone(state, input, lookAt)) {
    startShot(state, input, lookAt, input.nowMs);
    cut = true;
  }
  placeShot(state, input, lookAt, out);

  if (!cut && state.startedClear && input.screen !== null) {
    if (sightlineClear(input.screen, out.placement.position, lookAt)) {
      state.screenedSinceMs = null;
    } else {
      state.screenedSinceMs ??= input.nowMs;
      if (input.nowMs - state.screenedSinceMs >= SCREENED_CUT_MS
        && input.nowMs - state.startMs >= SCREENED_MIN_SHOT_MS) {
        startShot(state, input, lookAt, input.nowMs);
        placeShot(state, input, lookAt, out);
        cut = true;
      }
    }
  }
  out.cut = cut;
  return out;
}
