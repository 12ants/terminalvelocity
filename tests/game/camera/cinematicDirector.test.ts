import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VEHICLE_RIG, type BoomCaster } from '@/game/camera/cameraRig';
import {
  createCinematicDirectorState, createCinematicShot, directCinematicShot, PASS_BY_DONE_PAST,
  OPENING_SHOT_FOV, OPENING_SHOT_PACE, SCREENED_CUT_MS, SCREENED_MIN_SHOT_MS, SHOT_FOV, SHOT_MAX_MS, SHOT_MIN_MS, shotDurationAt, shotKindAt,
  type CinematicInput,
  type CinematicShotKind, type RouteAhead,
} from '@/game/camera/cinematicDirector';

const open: BoomCaster = () => null;
const flat = () => 0;
const dry = () => false;

/** A straight road due north (+z) from the origin, the subject on it at `traveled`. */
const northRoad = (traveled: () => number): RouteAhead => (ahead) => ({ x: 0, z: traveled() + ahead, heading: 0 });

const input = (overrides: Partial<CinematicInput>): CinematicInput => ({
  nowMs: 0,
  subjectKey: 'bus',
  position: new THREE.Vector3(),
  heading: 0,
  speed: 10,
  rig: VEHICLE_RIG,
  route: null,
  laneOffset: 1.9,
  groundHeightAt: flat,
  isWater: dry,
  cast: open,
  screen: null,
  ...overrides,
});

/** Films a subject driving north at `speed` for `seconds`, and returns each shot's kind
 * and start time, and the frames on which it cut. */
function film(fps: number, seconds: number, speed = 10, overrides: Partial<CinematicInput> = {}) {
  const state = createCinematicDirectorState(7);
  const shot = createCinematicShot();
  const shots: { kind: CinematicShotKind; startMs: number; index: number }[] = [];
  const cuts: number[] = [];
  let lastIndex = -1;
  for (let frame = 0; frame <= seconds * fps; frame += 1) {
    const nowMs = (frame * 1000) / fps;
    const z = (speed * nowMs) / 1000;
    directCinematicShot(state, input({
      nowMs, speed, position: new THREE.Vector3(0, 0, z), route: northRoad(() => z), ...overrides,
    }), shot);
    if (shot.cut) cuts.push(frame);
    if (state.shotIndex !== lastIndex) {
      shots.push({ kind: shot.kind, startMs: state.startMs, index: state.shotIndex });
      lastIndex = state.shotIndex;
      expect(shot.cut).toBe(true);
    }
  }
  return { shots, cuts };
}

describe('shot sequence', () => {
  it('is fixed by the seed, never repeats a set-up back to back, and holds each for 6 to 10s', () => {
    const kinds = Array.from({ length: 40 }, (_, index) => index);
    let previous: CinematicShotKind | null = null;
    const seen = new Set<CinematicShotKind>();
    for (const index of kinds) {
      const kind = shotKindAt(3, index, previous);
      expect(shotKindAt(3, index, previous)).toBe(kind);
      expect(kind).not.toBe(previous);
      seen.add(kind);
      previous = kind;
      const duration = shotDurationAt(3, index);
      expect(duration).toBeGreaterThanOrEqual(SHOT_MIN_MS);
      expect(duration).toBeLessThanOrEqual(SHOT_MAX_MS);
    }
    expect(seen.size).toBe(3);
  });

  it('cuts exactly at shot boundaries, and on the first frame', () => {
    const { shots, cuts } = film(60, 60);
    expect(cuts.length).toBe(shots.length);
    expect(cuts[0]).toBe(0);
    expect(shots.length).toBeGreaterThan(5);
  });

  it('calls the same shots at the same moments at 30 and 144 fps', () => {
    // Held still, so every shot is timed rather than ended by a pass-by event.
    const still = (fps: number) => film(fps, 120, 0, { position: new THREE.Vector3(), route: null }).shots;
    const slow = still(30);
    const fast = still(144);
    expect(fast.map((shot) => shot.kind)).toEqual(slow.map((shot) => shot.kind));
    slow.forEach((shot, index) => expect(Math.abs(fast[index].startMs - shot.startMs)).toBeLessThan(1e-6));

    // Moving, the pass-bys end on an event a frame can only catch late, but the sequence
    // of set-ups is still the same.
    const moving = (fps: number) => film(fps, 90).shots.filter((shot) => shot.startMs < 80_000).map((shot) => shot.kind);
    expect(moving(144)).toEqual(moving(30));
  });

  it('holds shots longer over the opening, the first one past the fade in from black', () => {
    // Held still, so every shot is timed rather than ended by a pass-by event.
    const paced = film(60, 120, 0, { position: new THREE.Vector3(), route: null, shotPace: OPENING_SHOT_PACE }).shots;
    const plain = film(60, 120, 0, { position: new THREE.Vector3(), route: null }).shots;
    expect(paced.length).toBeLessThan(plain.length);
    expect(paced[1].startMs).toBeGreaterThanOrEqual(SHOT_MIN_MS * OPENING_SHOT_PACE);
    // The film takes most of ten seconds to come up out of black; the first cut waits.
    expect(paced[1].startMs).toBeGreaterThan(9_000);
    for (let index = 1; index < paced.length; index += 1) {
      expect(paced[index].startMs - paced[index - 1].startMs).toBeLessThanOrEqual(SHOT_MAX_MS * OPENING_SHOT_PACE + 1);
    }
  });

  it('opens a new shot when the subject changes', () => {
    const state = createCinematicDirectorState();
    const shot = createCinematicShot();
    directCinematicShot(state, input({ nowMs: 0 }), shot);
    directCinematicShot(state, input({ nowMs: 100 }), shot);
    expect(shot.cut).toBe(false);
    directCinematicShot(state, input({ nowMs: 200, subjectKey: 'car' }), shot);
    expect(shot.cut).toBe(true);
    // And after leaving the mode, which the runtime marks by clearing the subject.
    state.subjectKey = null;
    directCinematicShot(state, input({ nowMs: 300, subjectKey: 'car' }), shot);
    expect(shot.cut).toBe(true);
  });
});

/** A director whose next shot is a pass-by, for the seed and index that give one. */
function atPassBy() {
  for (let seed = 0; seed < 50; seed += 1) {
    if (shotKindAt(seed, 0, null) === 'pass-by') return createCinematicDirectorState(seed);
  }
  throw new Error('no seed opens on a pass-by');
}

describe('pass-by', () => {
  it('plants on the kerb of the bus\'s route ahead, on a long lens, and holds still', () => {
    const state = atPassBy();
    const shot = createCinematicShot();
    const route = northRoad(() => 0);
    directCinematicShot(state, input({ route, speed: 10 }), shot);
    expect(shot.kind).toBe('pass-by');
    expect(shot.planted).toBe(true);
    expect(shot.fov).toBe(SHOT_FOV['pass-by']);
    const plant = shot.placement.position.clone();
    // Three-plus seconds of travel ahead, a few metres to the side of the road.
    expect(plant.z).toBeCloseTo(32, 6);
    expect(Math.abs(plant.x)).toBeGreaterThan(3);
    expect(Math.abs(plant.x)).toBeLessThan(12);
    // The same side the bus's lane is offset to.
    expect(Math.sign(plant.x)).toBe(1);
    expect(plant.y).toBeGreaterThanOrEqual(0.6);

    // It pans to follow without moving.
    directCinematicShot(state, input({ nowMs: 1000, route, position: new THREE.Vector3(0, 0, 10) }), shot);
    expect(shot.cut).toBe(false);
    expect(shot.placement.position.equals(plant)).toBe(true);
    expect(shot.placement.lookAt.z).toBeCloseTo(10, 6);
  });

  it('ends once the subject is 20m past the plant', () => {
    const state = atPassBy();
    const shot = createCinematicShot();
    directCinematicShot(state, input({ route: northRoad(() => 0), speed: 10 }), shot);
    const passed = (z: number, nowMs: number) => {
      directCinematicShot(state, input({ nowMs, position: new THREE.Vector3(0, 0, z) }), shot);
      return shot.cut;
    };
    expect(passed(32 + PASS_BY_DONE_PAST - 1, 4000)).toBe(false);
    expect(passed(32 + PASS_BY_DONE_PAST + 1, 4100)).toBe(true);
    expect(shot.kind).not.toBe('pass-by');
  });

  it('plants straight ahead of a body with no route', () => {
    const state = atPassBy();
    const shot = createCinematicShot();
    const east = Math.PI / 2;
    directCinematicShot(state, input({ heading: east, speed: 20, subjectKey: 'car' }), shot);
    expect(shot.kind).toBe('pass-by');
    expect(shot.placement.position.x).toBeCloseTo(64, 6);
    expect(Math.abs(shot.placement.position.z)).toBeCloseTo(7, 6);
  });

  it('falls back to another shot when the plant is blocked, in water, or cannot be checked', () => {
    const blocked: BoomCaster = (_origin, _direction, max) => max / 2;
    for (const overrides of [{ cast: blocked }, { isWater: () => true }, { cast: null }] as Partial<CinematicInput>[]) {
      const shot = createCinematicShot();
      directCinematicShot(atPassBy(), input({ route: northRoad(() => 0), ...overrides }), shot);
      expect(shot.kind).not.toBe('pass-by');
      expect(shot.planted).toBe(false);
    }
  });

  it('sits on the ground under the plant, not the subject\'s', () => {
    const shot = createCinematicShot();
    const hill = (_x: number, z: number) => z * 0.1;
    directCinematicShot(atPassBy(), input({ route: northRoad(() => 0), groundHeightAt: hill }), shot);
    expect(shot.placement.position.y).toBeGreaterThanOrEqual(hill(0, shot.placement.position.z) + 0.6);
  });
});

describe('crane', () => {
  function atCrane() {
    for (let seed = 0; seed < 50; seed += 1) {
      if (shotKindAt(seed, 0, null) === 'crane') return createCinematicDirectorState(seed);
    }
    throw new Error('no seed opens on a crane');
  }

  it('drifts round the subject from high up, rising, and does not swing when the subject turns', () => {
    const state = atCrane();
    const shot = createCinematicShot();
    directCinematicShot(state, input({ nowMs: 0 }), shot);
    expect(shot.kind).toBe('crane');
    const first = shot.placement.position.clone();
    const elevation = (p: THREE.Vector3) => Math.atan2(p.y - VEHICLE_RIG.targetUp, Math.hypot(p.x, p.z));
    directCinematicShot(state, input({ nowMs: 100, heading: 1.2 }), shot);
    // A tenth of a second later, turned 70 degrees: the crane has barely moved.
    expect(shot.placement.position.distanceTo(first)).toBeLessThan(0.5);
    directCinematicShot(state, input({ nowMs: SHOT_MIN_MS - 1 }), shot);
    expect(shot.cut).toBe(false);
    expect(elevation(shot.placement.position)).toBeGreaterThan(elevation(first));
    expect(shot.placement.position.y).toBeGreaterThan(0.6);
  });

  it('stays well clear of the flank shot\'s sightline whichever way it drifts', () => {
    // Bearings measured like the rig's: from straight ahead, positive to the right flank.
    const flank = Math.atan2(VEHICLE_RIG.cinematicSide, -VEHICLE_RIG.cinematicBack);
    const apart = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const drifts = new Set<number>();
    for (let seed = 0; seed < 200; seed += 1) {
      if (shotKindAt(seed, 0, null) !== 'crane') continue;
      const state = createCinematicDirectorState(seed);
      const shot = createCinematicShot();
      let first: number | null = null;
      let last = 0;
      for (let t = 0; t < state.durationMs || t === 0; t += 250) {
        directCinematicShot(state, input({ nowMs: t }), shot);
        if (t > 0 && shot.cut) break;
        last = Math.atan2(shot.placement.position.x, shot.placement.position.z);
        first ??= last;
        expect(apart(last, flank)).toBeGreaterThan(THREE.MathUtils.degToRad(45));
        // In front of the subject's shoulders, not behind them.
        expect(Math.abs(last)).toBeLessThan(Math.PI / 2);
      }
      drifts.add(Math.sign(last - (first ?? 0)));
    }
    expect(drifts).toEqual(new Set([1, -1]));
  });
});

/** A director whose first shot is `kind`, for the first seed that gives one. */
function opening(kind: CinematicShotKind) {
  for (let seed = 0; seed < 50; seed += 1) {
    if (shotKindAt(seed, 0, null) === kind) return createCinematicDirectorState(seed);
  }
  throw new Error(`no seed opens on a ${kind}`);
}

/** A screen (tree crowns) over every sightline that starts where `covers` says. */
const screenWhere = (covers: (origin: THREE.Vector3) => boolean): BoomCaster =>
  (origin, _direction, max) => (covers(origin) ? max / 2 : null);
const everywhere = screenWhere(() => true);

describe('screens', () => {
  it('takes the flank from the other side when trees stand on the rig\'s own', () => {
    const shot = createCinematicShot();
    // Heading north, the rig's own flank is at +x.
    directCinematicShot(opening('flank'), input({ screen: screenWhere((origin) => origin.x > 0) }), shot);
    expect(shot.kind).toBe('flank');
    expect(shot.placement.position.x).toBeCloseTo(-VEHICLE_RIG.cinematicSide, 6);
    expect(shot.placement.position.z).toBeCloseTo(-VEHICLE_RIG.cinematicBack, 6);

    const clear = createCinematicShot();
    directCinematicShot(opening('flank'), input({}), clear);
    expect(clear.placement.position.x).toBeCloseTo(VEHICLE_RIG.cinematicSide, 6);
  });

  it('goes up on the crane when both flanks are in the trees', () => {
    const shot = createCinematicShot();
    const canopy = screenWhere((origin) => origin.y < 10);
    directCinematicShot(opening('flank'), input({ screen: canopy }), shot);
    expect(shot.kind).toBe('crane');
    expect(shot.placement.position.y).toBeGreaterThan(10);
  });

  it('turns the crane round when it would start behind a tree', () => {
    const state = opening('crane');
    const free = createCinematicShot();
    directCinematicShot(createCinematicDirectorState(state.seed), input({}), free);
    const side = Math.sign(free.placement.position.x);
    const shot = createCinematicShot();
    directCinematicShot(state, input({ screen: screenWhere((origin) => Math.sign(origin.x) === side) }), shot);
    expect(shot.kind).toBe('crane');
    expect(Math.sign(shot.placement.position.x)).toBe(-side);
  });

  it('cuts from a crane to the kerb when both flanks are in the trees', () => {
    let seed = 0;
    while (!(shotKindAt(seed, 0, null) === 'crane' && shotKindAt(seed, 1, 'crane') === 'flank')) seed += 1;
    const state = createCinematicDirectorState(seed);
    const shot = createCinematicShot();
    // Everything above head height is in the canopy; the kerb, 1.4m up, sees under it.
    const canopy = screenWhere((origin) => origin.y > 3);
    const route = northRoad(() => 0);
    directCinematicShot(state, input({ route, screen: canopy }), shot);
    expect(shot.kind).toBe('crane');
    directCinematicShot(state, input({ nowMs: state.durationMs, route, screen: canopy }), shot);
    expect(shot.cut).toBe(true);
    expect(shot.kind).toBe('pass-by');
  });

  it('does not plant a pass-by behind a tree', () => {
    const shot = createCinematicShot();
    directCinematicShot(opening('pass-by'), input({ route: northRoad(() => 0), screen: everywhere }), shot);
    expect(shot.kind).not.toBe('pass-by');
  });

  it('cuts a shot short once trees have hidden the subject for a moment', () => {
    const state = opening('flank');
    const shot = createCinematicShot();
    let hidden = false;
    const screen = screenWhere(() => hidden);
    const at = (nowMs: number) => {
      directCinematicShot(state, input({ nowMs, screen }), shot);
      return shot.cut;
    };
    expect(at(0)).toBe(true);
    expect(at(1000)).toBe(false);
    // A tree sweeping past: hidden for less than the grace, so no cut.
    hidden = true;
    expect(at(2000)).toBe(false);
    expect(at(2000 + SCREENED_CUT_MS - 100)).toBe(false);
    hidden = false;
    expect(at(2000 + SCREENED_CUT_MS + 100)).toBe(false);
    // A stand of them: hidden past the grace, so the shot ends there.
    hidden = true;
    expect(at(3500)).toBe(false);
    expect(at(3500 + SCREENED_CUT_MS - 1)).toBe(false);
    expect(at(3500 + SCREENED_CUT_MS)).toBe(true);
    expect(state.shotIndex).toBe(1);
    expect(state.startMs).toBe(3500 + SCREENED_CUT_MS);
  });

  it('never cuts a shot short in its first moments, nor one with no clear side to cut to', () => {
    const early = opening('flank');
    const shot = createCinematicShot();
    let hidden = false;
    const screen = screenWhere(() => hidden);
    directCinematicShot(early, input({ nowMs: 0, screen }), shot);
    hidden = true;
    directCinematicShot(early, input({ nowMs: 100, screen }), shot);
    directCinematicShot(early, input({ nowMs: SCREENED_MIN_SHOT_MS - 1, screen }), shot);
    expect(shot.cut).toBe(false);
    directCinematicShot(early, input({ nowMs: SCREENED_MIN_SHOT_MS, screen }), shot);
    expect(shot.cut).toBe(true);

    // Deep in a wood, every set-up hidden from the start: the shot runs its full length.
    const wood = opening('flank');
    const held = createCinematicShot();
    directCinematicShot(wood, input({ nowMs: 0, screen: everywhere }), held);
    const length = wood.durationMs;
    for (let nowMs = 250; nowMs < length; nowMs += 250) {
      directCinematicShot(wood, input({ nowMs, screen: everywhere }), held);
      expect(held.cut).toBe(false);
    }
  });
});

describe('OPENING_SHOT_FOV', () => {
  it('is wider than the director\'s own lens for every shot', () => {
    for (const kind of Object.keys(SHOT_FOV) as Array<keyof typeof SHOT_FOV>) {
      expect(OPENING_SHOT_FOV[kind]).toBeGreaterThan(SHOT_FOV[kind]);
    }
  });
});
