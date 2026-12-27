import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { VEHICLE_RIG, type BoomCaster } from '@/game/camera/cameraRig';
import { createCinematicShot } from '@/game/camera/cinematicDirector';
import {
  createOpeningFilm, directOpeningFilm, FILM_ORDER, SIGN_FOV, SIGN_LANE_OFFSET, SIGN_RUN_UP, type FilmInput,
} from '@/game/camera/openingFilm';
import { fovForAspect } from '@/game/camera/cameraSettings';
import { chooseSignPlace } from '@/game/openingSign';

/** Travelling along +z with the kerb on the right, which is -x. */
const SIGN = { x: -SIGN_LANE_OFFSET, z: 215, heading: 0 };
const ACCELERATION = 1.15;
const CRUISE = 12.5;
const travelled = (seconds: number) => {
  const upToSpeed = CRUISE / ACCELERATION;
  return seconds < upToSpeed ? 0.5 * ACCELERATION * seconds ** 2 : CRUISE * (seconds - upToSpeed / 2);
};

function input(seconds: number, overrides: Partial<FilmInput> = {}): FilmInput {
  const z = travelled(seconds);
  return {
    nowMs: seconds * 1000,
    subjectKey: 'bus',
    position: new THREE.Vector3(0, 0, z),
    heading: 0,
    speed: Math.min(CRUISE, seconds * ACCELERATION),
    rig: VEHICLE_RIG,
    route: (ahead) => ({ x: 0, z: z + ahead, heading: 0 }),
    kerbSide: -1,
    groundHeightAt: () => 0,
    isWater: () => false,
    cast: () => null,
    screen: null,
    sign: SIGN,
    aspect: 16 / 9,
    ...overrides,
  };
}

/** Where a point falls on the screen, -1 to 1 each way, for the shot as given. */
function onScreen(shot: ReturnType<typeof createCinematicShot>, aspect: number, point: THREE.Vector3): THREE.Vector3 {
  const camera = new THREE.PerspectiveCamera(fovForAspect(shot.fov, aspect), aspect, 0.1, 1000);
  camera.position.copy(shot.placement.position);
  camera.lookAt(shot.placement.lookAt);
  camera.updateMatrixWorld();
  return point.clone().project(camera);
}

function film(seconds: number, overrides: Partial<FilmInput> = {}, fps = 30) {
  const state = createOpeningFilm();
  const shot = createCinematicShot();
  const cuts: { kind: string; at: number }[] = [];
  for (let frame = 0; frame <= seconds * fps; frame += 1) {
    directOpeningFilm(state, input(frame / fps, overrides), shot);
    if (shot.cut) cuts.push({ kind: shot.kind, at: frame / fps });
  }
  return cuts;
}

describe('the opening film', () => {
  /** Runs the film up to the cut to the sign, and returns it there. */
  function atSign(overrides: Partial<FilmInput> = {}) {
    const state = createOpeningFilm();
    const shot = createCinematicShot();
    for (let seconds = 0; seconds < 30; seconds += 1 / 30) {
      directOpeningFilm(state, input(seconds, overrides), shot);
      if (shot.kind === 'sign') return { state, shot, seconds };
    }
    throw new Error('the sign never came');
  }

  it('opens on the bus, and has the sign second', () => {
    const cuts = film(40);
    expect(cuts.slice(0, 3).map(({ kind }) => kind)).toEqual(['rise', 'sign', 'wheel']);
    // The first shot is seen after the fade from black, which takes most of ten seconds.
    expect(cuts[1].at).toBeGreaterThan(11);
    expect(cuts[1].at).toBeLessThan(15);
  });

  it('rises slowly to the sign, and only then the bus passes', () => {
    const { state, shot, seconds: began } = atSign();
    const plate = new THREE.Vector3(SIGN.x, 2.2, SIGN.z);
    expect(shot.fov).toBe(SIGN_FOV);
    expect(travelled(began)).toBeCloseTo(SIGN.z - SIGN_RUN_UP, -1);
    const start = shot.placement.position.clone();
    // The plate is over the top of the frame at first.
    expect(onScreen(shot, 16 / 9, plate).y).toBeGreaterThan(1);
    let previous = start.y;
    for (let seconds = began + 0.1; seconds < began + 8.4; seconds += 0.1) {
      directOpeningFilm(state, input(seconds), shot);
      expect(shot.cut).toBe(false);
      // Slow: under half a metre a second, and only up.
      expect(shot.placement.position.y).toBeGreaterThanOrEqual(previous);
      expect(shot.placement.position.y - previous).toBeLessThan(0.05);
      previous = shot.placement.position.y;
    }
    // Up at the plate before the bus's nose has reached the camera.
    expect(travelled(began + 8.4) + 6.2).toBeLessThan(start.z);
    expect(previous).toBeGreaterThan(start.y + 1);
    // All of it, inside the letterbox, to the kerb side and clear of WAKE UP in the middle.
    for (const [x, y] of [[0, 3.6], [-1.35, 1.25], [1.35, 1.25]]) {
      const corner = onScreen(shot, 16 / 9, new THREE.Vector3(SIGN.x + x, y, SIGN.z));
      expect(Math.abs(corner.y)).toBeLessThan(0.74);
      expect(corner.x).toBeGreaterThan(0.21);
      expect(corner.x).toBeLessThan(1);
    }
    // And it holds while the bus goes by, then cuts.
    const next = film(40)[2].at;
    expect(travelled(next)).toBeGreaterThan(SIGN.z + 20);
    expect(travelled(next)).toBeLessThan(SIGN.z + 30);
  });

  it('keeps the whole plate over WAKE UP on an upright phone', () => {
    const aspect = 9 / 20;
    const { state, shot, seconds } = atSign({ aspect });
    directOpeningFilm(state, input(seconds + 8.4, { aspect }), shot);
    for (const [x, y] of [[0, 3.6], [-1.35, 1.25], [1.35, 1.25]]) {
      const corner = onScreen(shot, aspect, new THREE.Vector3(SIGN.x + x, y, SIGN.z));
      expect(Math.abs(corner.x)).toBeLessThan(1);
      expect(corner.y).toBeGreaterThan(0.05);
      expect(corner.y).toBeLessThan(0.74);
    }
  });

  it('goes through every shot in order, and shows the sign once', () => {
    const cuts = film(150).map(({ kind }) => kind);
    expect(cuts.filter((kind) => kind === 'sign')).toHaveLength(1);
    const rest = cuts.filter((kind) => kind !== 'sign');
    expect(rest).toEqual(rest.map((_, index) => FILM_ORDER[index % FILM_ORDER.length]));
    expect(rest.length).toBeGreaterThan(FILM_ORDER.length);
  });

  it('never flashes a shot by, wherever the sign stands', () => {
    for (let z = 205; z <= 320; z += 5) {
      const cuts = film(60, { sign: { ...SIGN, z } });
      for (let index = 1; index < cuts.length; index += 1) {
        const length = cuts[index].at - cuts[index - 1].at;
        expect(length).toBeGreaterThan(5);
        expect(length).toBeLessThan(19.1);
      }
    }
  });

  it('cuts the same at 20 frames a second as at 120', () => {
    const kinds = (fps: number) => film(100, {}, fps).map(({ kind }) => kind);
    expect(kinds(20)).toEqual(kinds(120));
  });

  it('keeps every camera outside the bus and off the kerb-side verge while it is moving with it', () => {
    const state = createOpeningFilm();
    const shot = createCinematicShot();
    for (let frame = 0; frame < 150 * 30; frame += 1) {
      const at = input(frame / 30, { sign: null });
      directOpeningFilm(state, at, shot);
      if (shot.planted) continue;
      const { x, y, z } = shot.placement.position.clone().sub(at.position);
      expect(Math.abs(x) < 1.6 && y < 3.9 && Math.abs(z) < 6.3).toBe(false);
      expect(x).toBeGreaterThanOrEqual(-0.01);
      expect(y).toBeGreaterThan(0.6);
    }
  });

  it('goes on without the sign where none could stand', () => {
    expect(film(150, { sign: null }).map(({ kind }) => kind)).not.toContain('sign');
  });

  it('passes over a shot that is blocked, and cuts one that is hidden for more than a moment', () => {
    const fromAbove: BoomCaster = (origin, _direction, max) => (origin.y > 10 ? max / 2 : null);
    expect(film(150, { screen: fromAbove }).map(({ kind }) => kind)).not.toContain('overhead');
    const state = createOpeningFilm();
    const shot = createCinematicShot();
    let hidden = false;
    const screen: BoomCaster = (_origin, _direction, max) => (hidden ? max / 2 : null);
    directOpeningFilm(state, input(0, { sign: null, screen }), shot);
    hidden = true;
    directOpeningFilm(state, input(2, { sign: null, screen }), shot);
    expect(shot.cut).toBe(false);
    directOpeningFilm(state, input(3, { sign: null, screen }), shot);
    expect(shot.cut).toBe(true);
  });
});

describe('chooseSignPlace', () => {
  const straight = (metres: number) => ({ point: { x: 0, z: metres }, heading: 0 });

  it('takes the first clear place at the kerb, on either side of the road', () => {
    const right = chooseSignPlace(straight, -1, ({ z }) => z > 220)!;
    expect(right.x).toBeCloseTo(-SIGN_LANE_OFFSET);
    expect(right.z).toBeGreaterThan(220);
    expect(right.z).toBeLessThan(224);
    expect(chooseSignPlace(straight, 1, () => true)!.x).toBeCloseTo(SIGN_LANE_OFFSET);
  });

  it('keeps out of bends, and gives up rather than stand somewhere blocked', () => {
    const bend = (metres: number) => ({ point: { x: 0, z: metres }, heading: metres < 230 ? 0 : 0.6 });
    expect(chooseSignPlace(bend, -1, () => true)!.z).toBeLessThan(212.1);
    expect(chooseSignPlace(bend, -1, ({ z }) => z > 213)!.z).toBeGreaterThan(247);
    expect(chooseSignPlace(straight, -1, () => false)).toBeNull();
  });
});
