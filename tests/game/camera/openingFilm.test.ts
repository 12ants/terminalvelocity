import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { VEHICLE_RIG, type BoomCaster } from '@/game/camera/cameraRig';
import { createCinematicShot } from '@/game/camera/cinematicDirector';
import {
  createOpeningFilm, directOpeningFilm, FILM_ORDER, SIGN_FOV, SIGN_LANE_OFFSET, type FilmInput,
} from '@/game/camera/openingFilm';
import { fovForAspect } from '@/game/camera/cameraSettings';
import { chooseSignPlace } from '@/game/openingSign';

/** Travelling along +z with the kerb on the right, which is -x. */
const SIGN = { x: -SIGN_LANE_OFFSET, z: 95, heading: 0 };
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
  it('begins on the sign: rises slowly to it, and only then the bus passes', () => {
    const state = createOpeningFilm();
    const shot = createCinematicShot();
    const plate = new THREE.Vector3(SIGN.x, 2.3, SIGN.z);
    directOpeningFilm(state, input(0), shot);
    expect(shot.kind).toBe('sign');
    expect(shot.fov).toBe(SIGN_FOV);
    const start = shot.placement.position.clone();
    // The plate is over the top of the frame at first.
    expect(onScreen(shot, 16 / 9, plate).y).toBeGreaterThan(1);
    let previous = start.y;
    for (let seconds = 0.1; seconds < 12; seconds += 0.1) {
      directOpeningFilm(state, input(seconds), shot);
      expect(shot.cut).toBe(false);
      // Slow: under half a metre a second, and only up.
      expect(shot.placement.position.y).toBeGreaterThanOrEqual(previous);
      expect(shot.placement.position.y - previous).toBeLessThan(0.05);
      previous = shot.placement.position.y;
    }
    // Up at the plate before the bus has reached the camera.
    expect(travelled(12)).toBeLessThan(start.z);
    expect(previous).toBeGreaterThan(start.y + 1);
    const seen = onScreen(shot, 16 / 9, plate);
    expect(Math.abs(seen.y)).toBeLessThan(0.6);
    // To the kerb side, clear of WAKE UP in the middle.
    expect(seen.x).toBeGreaterThan(0.25);
    // And it holds while the bus goes by, then cuts.
    const cuts = film(30);
    const next = cuts[1].at;
    expect(travelled(next)).toBeGreaterThan(SIGN.z + 20);
    expect(travelled(next)).toBeLessThan(SIGN.z + 30);
  });

  it('keeps the whole plate in the frame on an upright phone', () => {
    const state = createOpeningFilm();
    const shot = createCinematicShot();
    const aspect = 9 / 20;
    directOpeningFilm(state, input(0, { aspect }), shot);
    directOpeningFilm(state, input(11.5, { aspect }), shot);
    for (const side of [-1.15, 1.15]) {
      expect(Math.abs(onScreen(shot, aspect, new THREE.Vector3(SIGN.x + side, 2.3, SIGN.z)).x)).toBeLessThan(1);
    }
  });

  it('goes through every shot in order, and shows the sign once', () => {
    const cuts = film(150);
    expect(cuts.slice(0, FILM_ORDER.length).map(({ kind }) => kind)).toEqual(FILM_ORDER);
    expect(cuts.slice(FILM_ORDER.length).map(({ kind }) => kind)).not.toContain('sign');
    for (let index = 2; index < cuts.length; index += 1) {
      expect(cuts[index].at - cuts[index - 1].at).toBeGreaterThan(4);
      expect(cuts[index].at - cuts[index - 1].at).toBeLessThan(12);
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

  it('begins without the sign where none could stand', () => {
    expect(film(1, { sign: null })[0].kind).toBe('wheel');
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
    const right = chooseSignPlace(straight, -1, ({ z }) => z > 100)!;
    expect(right.x).toBeCloseTo(-SIGN_LANE_OFFSET);
    expect(right.z).toBeGreaterThan(100);
    expect(right.z).toBeLessThan(104);
    expect(chooseSignPlace(straight, 1, () => true)!.x).toBeCloseTo(SIGN_LANE_OFFSET);
  });

  it('keeps out of bends, and gives up rather than stand somewhere blocked', () => {
    const bend = (metres: number) => ({ point: { x: 0, z: metres }, heading: metres < 110 ? 0 : 0.6 });
    expect(chooseSignPlace(bend, -1, () => true)!.z).toBeLessThan(92.1);
    expect(chooseSignPlace(bend, -1, ({ z }) => z > 95)!.z).toBeGreaterThan(127);
    expect(chooseSignPlace(straight, -1, () => false)).toBeNull();
  });
});
