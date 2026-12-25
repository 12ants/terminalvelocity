import { describe, expect, it } from 'vitest';

import {
  canMount,
  createHorseState,
  dismount,
  GAIT_SPEED_MPS,
  mount as startMounting,
  MOUNT_RANGE_METERS,
  moveProgress,
  release,
  stepHorse,
  type HorseState,
} from '@/game/vehicles/horseBody';
import { DISMOUNT_SECONDS, MOUNT_SECONDS } from '@/game/player/riderPose';

const flatGround = () => 0;
/** In the saddle, the climb up over with. */
const mount = (state: HorseState, rider: { x: number; z: number }) => (
  stepHorse(startMounting(state, rider), { gait: 'stand', turn: 0 }, MOUNT_SECONDS, () => state.y)
);

describe('horseBody', () => {
  it('starts idle and unmounted', () => {
    const horse = createHorseState(10, 20);
    expect(horse.mode).toBe('idle');
    expect(horse.gait).toBe('stand');
    expect(horse.x).toBe(10);
    expect(horse.z).toBe(20);
  });

  it('can be mounted from within range', () => {
    const horse = createHorseState(0, 0);
    expect(canMount(horse, { x: 1, z: 0 })).toBe(true);
    expect(canMount(horse, { x: MOUNT_RANGE_METERS + 1, z: 0 })).toBe(false);
  });

  it('takes the time to get on, standing still and steered by nobody, then is ridden', () => {
    let horse = startMounting(createHorseState(0, 0), { x: 1, z: 0 }, -1);
    expect(horse.mode).toBe('mounting');
    expect(horse.side).toBe(-1);
    horse = stepHorse(horse, { gait: 'canter', turn: 1 }, MOUNT_SECONDS / 2, flatGround);
    expect(horse).toMatchObject({ mode: 'mounting', x: 0, z: 0, heading: 0, speed: 0 });
    expect(moveProgress(horse)).toBeCloseTo(0.5, 5);
    horse = stepHorse(horse, { gait: 'canter', turn: 1 }, MOUNT_SECONDS / 2 + 0.01, flatGround);
    expect(horse.mode).toBe('mounted');
  });

  it('refuses to mount from out of range', () => {
    const horse = createHorseState(0, 0);
    const mounted = mount(horse, { x: 100, z: 0 });
    expect(mounted.mode).toBe('idle');
  });

  it('gets off standing still, and is left idle when the feet are down', () => {
    let horse = dismount(mount(createHorseState(0, 0), { x: 0, z: 0 }));
    expect(horse.mode).toBe('dismounting');
    horse = stepHorse(horse, { gait: 'canter', turn: 1 }, DISMOUNT_SECONDS / 2, flatGround);
    expect(horse).toMatchObject({ mode: 'dismounting', x: 0, z: 0 });
    horse = stepHorse(horse, { gait: 'canter', turn: 1 }, DISMOUNT_SECONDS / 2 + 0.01, flatGround);
    expect(horse).toMatchObject({ mode: 'idle', gait: 'stand', speed: 0 });
  });

  it('pulls up before letting a rider off at a canter', () => {
    let horse: HorseState = { ...mount(createHorseState(0, 0), { x: 0, z: 0 }), gait: 'canter', speed: GAIT_SPEED_MPS.canter };
    horse = dismount(horse);
    let ticks = 0;
    while (horse.moving === 0 && ticks < 600) {
      const before = horse.speed;
      horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flatGround);
      expect(horse.speed).toBeLessThan(before);
      ticks += 1;
    }
    expect(ticks / 60).toBeGreaterThan(0.5);
    expect(ticks / 60).toBeLessThan(2);
  });

  it('cannot be got off half way up, and lets go at once when the rider is taken', () => {
    const climbing = startMounting(createHorseState(0, 0), { x: 0, z: 0 });
    expect(dismount(climbing)).toBe(climbing);
    expect(release(climbing).mode).toBe('idle');
  });

  it('gathers speed and sheds it over strides rather than at once', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flatGround);
    expect(horse.speed).toBeLessThan(0.2);
    for (let tick = 0; tick < 180; tick += 1) horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flatGround);
    expect(horse.speed).toBeCloseTo(GAIT_SPEED_MPS.canter, 5);
    horse = stepHorse(horse, { gait: 'stand', turn: 0 }, 1 / 60, flatGround);
    expect(horse.speed).toBeGreaterThan(8);
  });

  it('is held at a wall and does not go on galloping against it', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    const wall = (point: { x: number; z: number }) => ({ x: point.x, z: Math.min(point.z, 3) });
    for (let tick = 0; tick < 240; tick += 1) {
      horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flatGround, () => true, wall);
    }
    expect(horse.z).toBeCloseTo(3, 5);
    expect(horse.speed).toBeLessThan(0.2);
  });

  it('goes where its own mind takes it with nobody on, by the same rules', () => {
    const stepped = stepHorse(createHorseState(0, 0), { gait: 'walk', turn: 0 }, 1, flatGround);
    expect(stepped).toMatchObject({ mode: 'idle', gait: 'walk' });
    expect(stepped.z).toBeCloseTo(GAIT_SPEED_MPS.walk, 5);
  });

  it('leaps over what it could not go through, and lands at the pace it left at', () => {
    let horse: HorseState = { ...mount(createHorseState(0, 0), { x: 0, z: 0 }), speed: GAIT_SPEED_MPS.gallop };
    horse = stepHorse(horse, { gait: 'gallop', turn: 0, jump: true }, 1 / 60, flatGround);
    let highest = 0;
    let ticks = 1;
    while (horse.vy !== null && ticks < 200) {
      horse = stepHorse(horse, { gait: 'stand', turn: 0 }, 1 / 60, flatGround);
      highest = Math.max(highest, horse.y);
      ticks += 1;
    }
    expect(highest).toBeGreaterThan(1.2);
    expect(ticks / 60).toBeLessThan(1.1);
    expect(horse).toMatchObject({ y: 0, speed: GAIT_SPEED_MPS.gallop });
    expect(horse.z).toBeGreaterThan(12);
  });

  it('does not buzz along the ground on a held jump, and is not got off in the air', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    let leaps = 0;
    for (let tick = 0; tick < 180; tick += 1) {
      const before = horse.vy;
      horse = stepHorse(horse, { gait: 'canter', turn: 0, jump: true }, 1 / 60, flatGround);
      if (before === null && horse.vy !== null) leaps += 1;
    }
    expect(leaps).toBeGreaterThan(1);
    expect(leaps).toBeLessThan(4);
    let off = dismount({ ...mount(createHorseState(0, 0), { x: 0, z: 0 }), y: 1, vy: 0 });
    while (off.vy !== null) {
      expect(off.moving).toBe(0);
      off = stepHorse(off, { gait: 'stand', turn: 0 }, 1 / 60, flatGround);
    }
    expect(off.y).toBe(0);
  });

  it('falls off a ledge rather than being put at the foot of it, and is carried down a hill', () => {
    const ledge = (point: { z: number }) => (point.z > 1 ? -2 : 0);
    let horse: HorseState = { ...mount(createHorseState(0, 0), { x: 0, z: 0 }), speed: 8 };
    let fell = 0;
    for (let tick = 0; tick < 120; tick += 1) {
      const before = horse.y;
      horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, ledge);
      expect(before - horse.y).toBeLessThan(0.2);
      if (horse.vy !== null) fell += 1;
    }
    expect(fell).toBeGreaterThan(20);
    expect(horse.y).toBe(-2);
    horse = { ...mount(createHorseState(0, 0), { x: 0, z: 0 }), speed: 15 };
    for (let tick = 0; tick < 60; tick += 1) {
      horse = stepHorse(horse, { gait: 'gallop', turn: 0 }, 1 / 60, (point) => point.z * -0.6);
      expect(horse.vy).toBeNull();
    }
  });

  it('walking moves forward at the walk speed', () => {
    let horse = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    horse = stepHorse(horse, { gait: 'walk', turn: 0 }, 1, flatGround);
    // heading 0 faces -z in this world's convention (matches the car/player forward axis).
    expect(Math.hypot(horse.x, horse.z)).toBeCloseTo(GAIT_SPEED_MPS.walk, 5);
  });

  it('canter covers more ground per second than trot, trot more than walk', () => {
    let w = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    let t = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    let c = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    w = stepHorse(w, { gait: 'walk', turn: 0 }, 1, flatGround);
    t = stepHorse(t, { gait: 'trot', turn: 0 }, 1, flatGround);
    c = stepHorse(c, { gait: 'canter', turn: 0 }, 1, flatGround);
    const dist = (h: { x: number; z: number }) => Math.hypot(h.x, h.z);
    expect(dist(t)).toBeGreaterThan(dist(w));
    expect(dist(c)).toBeGreaterThan(dist(t));
  });

  it('turning changes heading over time', () => {
    let horse = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    horse = stepHorse(horse, { gait: 'walk', turn: 1 }, 1, flatGround);
    expect(horse.heading).not.toBe(0);
  });

  it('follows terrain height every step: no hovering, no sinking', () => {
    let horse = mount(createHorseState(0, 0, 0), { x: 0, z: 0 });
    const slope = (point: { x: number; z: number }) => point.z * -0.1; // rises as z decreases
    horse = stepHorse(horse, { gait: 'trot', turn: 0 }, 1, slope);
    expect(horse.y).toBeCloseTo(slope({ x: horse.x, z: horse.z }), 6);
  });

  it('is deterministic: same input and dt produce the same resulting state', () => {
    const start = mount(createHorseState(5, 5, 0.3), { x: 5, z: 5 });
    const a = stepHorse(start, { gait: 'trot', turn: 0.5 }, 0.25, (p) => p.x * 0.01);
    const b = stepHorse(start, { gait: 'trot', turn: 0.5 }, 0.25, (p) => p.x * 0.01);
    expect(a).toEqual(b);
  });

  it('a full mount -> ride -> dismount cycle ends idle at the dismount position', () => {
    let horse = createHorseState(0, 0, 0);
    horse = mount(horse, { x: 0, z: 0 });
    horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 2, flatGround);
    const rodeDistance = Math.hypot(horse.x, horse.z);
    expect(rodeDistance).toBeCloseTo(GAIT_SPEED_MPS.canter * 2, 5);
    const { x, z } = horse;
    horse = stepHorse({ ...dismount(horse), speed: 0 }, { gait: 'stand', turn: 0 }, DISMOUNT_SECONDS, flatGround);
    expect(horse).toMatchObject({ mode: 'idle', x, z });
  });
});

describe('refusing deep water', () => {
  const flat = () => 0;
  /** Standable everywhere on the near side of x = 10; deep water beyond it. */
  const shore = (point: { x: number }) => point.x < 10;

  it('rides right up to the water and then stops', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    // Heading +x, at a canter, for long enough to be well past the shore if nothing
    // stopped it.
    horse = { ...horse, heading: Math.PI / 2 };
    for (let tick = 0; tick < 600; tick += 1) {
      horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flat, shore);
    }
    expect(horse.x).toBeLessThan(10);
    expect(horse.x).toBeGreaterThan(9);
  });

  it('still turns while held against the edge, so the rider can leave', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    horse = { ...horse, heading: Math.PI / 2, x: 9.99 };
    const facing = horse.heading;
    // Pressed into the water and turning: the step is refused, the turn is not.
    horse = stepHorse(horse, { gait: 'canter', turn: 1 }, 1 / 60, flat, shore);
    expect(horse.x).toBeLessThan(10);
    expect(horse.x).toBeCloseTo(9.99, 2);
    expect(horse.heading).not.toBeCloseTo(facing, 5);

    // Turned around, it can ride away from the water again.
    horse = { ...horse, heading: -Math.PI / 2 };
    const left = stepHorse(horse, { gait: 'canter', turn: 0 }, 1 / 60, flat, shore);
    expect(left.x).toBeLessThan(9.99);
  });

  it('goes anywhere when no ground test is given, exactly as it did before', () => {
    let horse = mount(createHorseState(0, 0), { x: 0, z: 0 });
    horse = { ...horse, heading: Math.PI / 2 };
    horse = stepHorse(horse, { gait: 'canter', turn: 0 }, 1, flat);
    expect(horse.x).toBeGreaterThan(1);
  });
});
