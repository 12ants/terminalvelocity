import { describe, expect, it } from 'vitest';
import {
  BOXMAN_CLIP_SECONDS, BOXMAN_HARD_LANDING, BOXMAN_JOG_REFERENCE_SPEED, BOXMAN_SCRIPTED_RATE, boxmanClip,
  boxmanClipLoops, boxmanFadeSeconds, boxmanTimeScale, createBoxmanAnimator, INDOOR_MIN_TIME_SCALE,
  INDOOR_TRANSITION_RATE, stepBoxmanAnimator, type BoxmanAnimator, type BoxmanClip, type BoxmanMotion,
} from '@/game/player/boxmanAnimation';

const still: BoxmanMotion = {
  speed: 0, running: false, grounded: true, verticalVelocity: 0, swimming: false, climbing: false,
};

describe('boxmanClip', () => {
  it('stands, jogs and sprints with the ground speed and Shift', () => {
    expect(boxmanClip(still)).toBe('idle');
    expect(boxmanClip({ ...still, speed: 3 })).toBe('run');
    expect(boxmanClip({ ...still, speed: 6, running: true })).toBe('sprint');
    // Shift held against a wall is still standing.
    expect(boxmanClip({ ...still, speed: 0.1, running: true })).toBe('idle');
  });

  it('jumps, then falls, in the air', () => {
    expect(boxmanClip({ ...still, grounded: false, verticalVelocity: 4 })).toBe('jump_idle');
    expect(boxmanClip({ ...still, grounded: false, verticalVelocity: 4, speed: 5 })).toBe('jump_running');
    expect(boxmanClip({ ...still, grounded: false, verticalVelocity: -2 })).toBe('falling');
  });

  it('jogs rather than sprints through the water, and hangs on while climbing', () => {
    expect(boxmanClip({ ...still, swimming: true, speed: 2, running: true })).toBe('run');
    expect(boxmanClip({ ...still, climbing: true, grounded: false, verticalVelocity: 1 })).toBe('falling');
  });
});

describe('boxmanTimeScale', () => {
  it('plays the stride clips at the ground speed, within limits, and the rest as authored', () => {
    expect(boxmanTimeScale('run', BOXMAN_JOG_REFERENCE_SPEED)).toBeCloseTo(1);
    expect(boxmanTimeScale('run', 0.2)).toBe(0.6);
    expect(boxmanTimeScale('sprint', 50)).toBe(1.6);
    expect(boxmanTimeScale('idle', 3)).toBe(1);
    // Backwards, the stride runs in reverse at the same rate.
    expect(boxmanTimeScale('run', BOXMAN_JOG_REFERENCE_SPEED, true)).toBeCloseTo(-1);
  });

  it('plays the stride slower indoors, where the walk is a shuffle', () => {
    // Outdoors a slow walk is held at the floor, so the feet outrun the body.
    expect(boxmanTimeScale('run', 1.2)).toBe(0.6);
    // Indoors the stride follows the ground speed further down.
    expect(boxmanTimeScale('run', 1.5, false, true)).toBeCloseTo(1.5 / BOXMAN_JOG_REFERENCE_SPEED, 6);
    expect(boxmanTimeScale('run', 0.3, false, true)).toBe(INDOOR_MIN_TIME_SCALE);
    expect(boxmanTimeScale('run', 1.5, true, true)).toBeCloseTo(-1.5 / BOXMAN_JOG_REFERENCE_SPEED, 6);
    // And setting off, pulling up and turning slow down with it; the rest play as authored.
    expect(boxmanTimeScale('start_forward', 1.2, false, true)).toBe(INDOOR_TRANSITION_RATE);
    expect(boxmanTimeScale('stop', 0, false, true)).toBe(INDOOR_TRANSITION_RATE);
    expect(boxmanTimeScale('start_forward', 1.2)).toBe(1);
    expect(boxmanTimeScale('idle', 0, false, true)).toBe(1);
  });

  it('plays a jump once rather than looping it', () => {
    expect(boxmanClipLoops('jump_running')).toBe(false);
    expect(boxmanClipLoops('run')).toBe(true);
  });
});

describe('stepBoxmanAnimator', () => {
  const tick = 1 / 60;
  /** Steps the animator through `seconds` of the same motion and returns the last pose. */
  function hold(state: BoxmanAnimator, motion: BoxmanMotion, seconds: number) {
    let pose = stepBoxmanAnimator(state, motion, tick);
    for (let t = tick; t < seconds; t += tick) pose = stepBoxmanAnimator(state, motion, tick);
    return pose;
  }
  const walking: BoxmanMotion = { ...still, speed: 3.1 };

  it('sets off with the start clip, then strides', () => {
    const state = createBoxmanAnimator();
    expect(stepBoxmanAnimator(state, walking, tick).clip).toBe('start_forward');
    expect(hold(state, walking, BOXMAN_CLIP_SECONDS.start_forward + 0.05).clip).toBe('run');
  });

  it('pulls up with the stop clip, then stands', () => {
    const state = createBoxmanAnimator();
    hold(state, walking, 1);
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('stop');
    expect(hold(state, still, BOXMAN_CLIP_SECONDS.stop + 0.05).clip).toBe('idle');
  });

  it('walks back as the stride in reverse, and stops from it without the forward pull-up', () => {
    const state = createBoxmanAnimator();
    const back = { ...still, speed: 1.7, backward: true };
    const pose = stepBoxmanAnimator(state, back, tick);
    // No setting-off clip either: it is a step back, not a start forward.
    expect(pose.clip).toBe('run');
    expect(pose.timeScale).toBeLessThan(0);
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('idle');
    // Shift does not sprint backwards.
    expect(boxmanClip({ ...back, running: true })).toBe('run');
  });

  it('turns on the spot with the rotate clips', () => {
    const state = createBoxmanAnimator();
    expect(stepBoxmanAnimator(state, { ...still, turn: 1 }, tick).clip).toBe('rotate_left');
    expect(stepBoxmanAnimator(state, { ...still, turn: -1 }, tick).clip).toBe('rotate_right');
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('idle');
  });

  it('lands by how hard it came down: a dip, a standing landing, or the roll', () => {
    const landing = (fall: number, motion: BoxmanMotion) => {
      const state = createBoxmanAnimator();
      stepBoxmanAnimator(state, { ...motion, grounded: false, verticalVelocity: fall }, tick);
      return stepBoxmanAnimator(state, motion, tick).clip;
    };
    // An ordinary jump comes down at its own take-off speed, 5.4 m/s.
    expect(landing(-5.4, walking)).toBe('drop_running');
    expect(landing(-5.4, still)).toBe('drop_idle');
    expect(landing(-1, walking)).toBe('run');
    // Off a wall, faster than the hard-landing speed, it rolls out of it, moving or not.
    expect(landing(BOXMAN_HARD_LANDING - 1, walking)).toBe('drop_running_roll');
    expect(landing(BOXMAN_HARD_LANDING - 1, still)).toBe('drop_running_roll');
  });

  it('lets walking on cut a standing landing short, but plays the roll out', () => {
    const state = createBoxmanAnimator();
    stepBoxmanAnimator(state, { ...still, grounded: false, verticalVelocity: -5 }, tick);
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('drop_idle');
    expect(stepBoxmanAnimator(state, walking, tick).clip).toBe('start_forward');

    const rolling = createBoxmanAnimator();
    stepBoxmanAnimator(rolling, { ...still, grounded: false, verticalVelocity: -12 }, tick);
    expect(stepBoxmanAnimator(rolling, walking, tick).clip).toBe('drop_running_roll');
    expect(stepBoxmanAnimator(rolling, walking, tick).clip).toBe('drop_running_roll');
  });

  it('does not land at the top of a climb', () => {
    const state = createBoxmanAnimator();
    stepBoxmanAnimator(state, { ...still, climbing: true, grounded: false, verticalVelocity: -1 }, tick);
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('idle');
  });

  it('plays a scripted clip over the motion, a fifth quicker, and lands nothing after it', () => {
    const state = createBoxmanAnimator();
    const pose = stepBoxmanAnimator(state, { ...walking, scripted: 'open_door_standing_right' }, tick);
    expect(pose).toEqual({ clip: 'open_door_standing_right', timeScale: BOXMAN_SCRIPTED_RATE });
    expect(stepBoxmanAnimator(state, still, tick).clip).toBe('idle');
  });

  it('plays a scripted clip at the script\'s own rate when it has one', () => {
    const state = createBoxmanAnimator();
    expect(stepBoxmanAnimator(state, { ...still, scripted: 'sitting', scriptedRate: 1 }, tick))
      .toEqual({ clip: 'sitting', timeScale: 1 });
    expect(stepBoxmanAnimator(state, { ...still, scripted: 'stand_up_left', scriptedRate: 0.3 }, tick))
      .toEqual({ clip: 'stand_up_left', timeScale: 0.3 });
  });

  it('sets off and pulls up at the slower indoor pace aboard', () => {
    const state = createBoxmanAnimator();
    const indoors = { ...walking, speed: 1.5, indoors: true };
    expect(stepBoxmanAnimator(state, indoors, tick)).toEqual({ clip: 'start_forward', timeScale: INDOOR_TRANSITION_RATE });
    // Still setting off a tick later, at the same slow rate rather than the authored one.
    expect(stepBoxmanAnimator(state, indoors, tick)).toEqual({ clip: 'start_forward', timeScale: INDOOR_TRANSITION_RATE });
    // The start clip lasts longer in wall-clock time, by the rate it plays at.
    let ticks = 2;
    while (stepBoxmanAnimator(state, indoors, tick).clip === 'start_forward') ticks += 1;
    expect(ticks * tick).toBeGreaterThan(BOXMAN_CLIP_SECONDS.start_forward / INDOOR_TRANSITION_RATE - 2 * tick);
    expect(stepBoxmanAnimator(state, indoors, tick).timeScale).toBeCloseTo(1.5 / BOXMAN_JOG_REFERENCE_SPEED, 6);
  });

  it('plays the one-shots once and loops the rest', () => {
    for (const clip of Object.keys(BOXMAN_CLIP_SECONDS) as BoxmanClip[]) expect(boxmanClipLoops(clip)).toBe(false);
    for (const clip of ['idle', 'run', 'sprint', 'falling', 'rotate_left'] as const) expect(boxmanClipLoops(clip)).toBe(true);
    expect(boxmanFadeSeconds('drop_running_roll')).toBeLessThan(boxmanFadeSeconds('stop'));
  });
});

describe('vehicle clips', () => {
  it('plays seat and door actions once and keeps driving looped', () => {
    expect(boxmanClipLoops('sit_down_left')).toBe(false);
    expect(boxmanClipLoops('stand_up_right')).toBe(false);
    expect(boxmanClipLoops('enter_airplane_left')).toBe(false);
    expect(boxmanClipLoops('driving')).toBe(true);
    expect(boxmanClipLoops('sitting')).toBe(true);
  });
});
