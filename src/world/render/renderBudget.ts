/**
 * Frame-time-adaptive render budget: watches a rolling average frame time and, when
 * it's sustainedly slow, produces a 0..1 scale the renderer pulls its
 * building-related caps inward by (facade instance count, building draw distance,
 * street-light count — see threeWorld.ts's setRenderBudgetScale). Scales back up once
 * frame time recovers. This sits *below* the user's chosen RENDER_QUALITY tier: it
 * only ever narrows what that tier allows, never widens past it — scale 1 reproduces
 * the tier exactly.
 *
 * Deliberately asymmetric hysteresis (react to slowness in under a second, only
 * restore after several seconds of headroom) — stepping back up too eagerly would
 * flap the instance count right back into the slowdown that triggered the step down.
 *
 * With automatic quality off it is a floor instead ('floor'): the player's settings stand
 * until the game nears ten frames a second, at which it can hardly be steered.
 */
export type BudgetAim = 'smooth' | 'floor';

interface RenderBudget {
  /** Feed one frame's delta time in seconds, and what the scale is for: another aim than the
   * last one's starts over from full scale. Returns true if the scale changed. */
  sample(dtSeconds: number, aim?: BudgetAim): boolean;
  getScale(): number;
}

/** Rolling window size (frames) the average frame time is computed over — long enough
 * to ignore a single stall (a GC pause, a one-off geometry rebuild) but short enough
 * to react to a real sustained slowdown within about half a second at 60fps. */
const SAMPLE_WINDOW = 30;
/** Below ~45fps on average, we're meaningfully behind; above ~55fps there's clear
 * headroom to restore. The gap between the two (not one shared threshold) is what
 * stops the scale from oscillating right at the boundary. */
const STEP_DOWN_FRAME_MS = 1000 / 45;
const STEP_UP_FRAME_MS = 1000 / 55;
/** The floor's: acted on at 14 a second, so that ten is not reached first. Up again above the
 * 50 ms at which the frame pacer holds a slow game's frames (framePacer.ts), or a held one
 * would never be. */
const FLOOR_DOWN_FRAME_MS = 1000 / 14;
const FLOOR_UP_FRAME_MS = 1000 / 18.5;
/** Frames this long are under the floor already, and lose two steps at once. */
const UNDER_FLOOR_MS = 95;
/** Consecutive *sampled* (not necessarily consecutive real) frames the rolling average
 * must stay past a threshold before the scale actually moves. */
const STEP_DOWN_AFTER = 45;
const STEP_UP_AFTER = 180;
/**
 * The same streaks in time, for a machine too slow for the frame counts: at 3 fps, 45
 * frames was 15 s a step, and the four steps a software-rendered Nacka needed to reach its
 * level took a minute after the curtain lifted, all of it at a third of the frame rate it
 * settled at. Counted only over frames that are past the threshold themselves, not over a
 * rolling average one stall holds past it for a whole window, and over a few frames at
 * least, so a single long frame never moves the scale.
 */
const STEP_DOWN_AFTER_MS = 1_500;
const FLOOR_DOWN_AFTER_MS = 700;
const STEP_UP_AFTER_MS = 6_000;
const MIN_TIMED_STREAK = 4;
/**
 * A step up that is undone within RELAPSE_MS did not hold, so the next one waits twice as
 * long, up to MAX_PATIENCE times. Without it a phone fast enough at one level and too slow at
 * the next went up and down between them every eight seconds for as long as it was played,
 * rebuilding the near buildings and changing the resolution each time.
 *
 * It is the level that is remembered, not the step: a slow frame rate loses two at once, and
 * the first of the two steps back holds, which used to clear the way for the one that does not.
 */
const RELAPSE_MS = 15_000;
const MAX_PATIENCE = 16;
const MIN_SCALE = 0.35;
const SCALE_STEP = 0.15;

export function createRenderBudget(): RenderBudget {
  const samples: number[] = [];
  let sum = 0;
  let scale = 1;
  let aim: BudgetAim = 'smooth';
  let slowStreak = 0;
  let fastStreak = 0;
  /** Runs of frames each past its threshold, in frames and in their milliseconds. */
  let slowRun = 0;
  let slowRunMs = 0;
  let fastRun = 0;
  let fastRunMs = 0;
  /** How many times longer than usual the next step up waits, and the time since the last
   * one, or Infinity once it has held (or there was none). */
  let patience = 1;
  let sinceStepUpMs = Infinity;
  /** The level that did not hold: patience is for going back to it, not for those under it. */
  let failed = Infinity;

  /** After a step the window still holds the frames from before it, which at a few frames
   * a second would be read as the new scale's for seconds and step again on their account. */
  const restart = () => {
    samples.length = 0;
    sum = 0;
    slowStreak = 0;
    fastStreak = 0;
    slowRun = 0;
    slowRunMs = 0;
    fastRun = 0;
    fastRunMs = 0;
  };

  const reset = () => {
    const changed = scale !== 1;
    scale = 1;
    patience = 1;
    failed = Infinity;
    sinceStepUpMs = Infinity;
    restart();
    return changed;
  };

  return {
    sample(dtSeconds, nextAim = 'smooth') {
      if (nextAim !== aim) {
        aim = nextAim;
        return reset();
      }
      const floor = aim === 'floor';
      const downMs = floor ? FLOOR_DOWN_FRAME_MS : STEP_DOWN_FRAME_MS;
      const upMs = floor ? FLOOR_UP_FRAME_MS : STEP_UP_FRAME_MS;
      const ms = Math.max(0, dtSeconds) * 1000;
      samples.push(ms);
      sum += ms;
      if (samples.length > SAMPLE_WINDOW) sum -= samples.shift()!;
      const average = sum / samples.length;
      if (sinceStepUpMs !== Infinity) {
        sinceStepUpMs += ms;
        if (sinceStepUpMs > RELAPSE_MS) {
          sinceStepUpMs = Infinity;
          if (scale > failed - SCALE_STEP / 2) {
            patience = 1;
            failed = Infinity;
          }
        }
      }

      if (average > downMs) {
        slowStreak += 1;
        fastStreak = 0;
      } else if (average < upMs) {
        fastStreak += 1;
        slowStreak = 0;
      } else {
        slowStreak = 0;
        fastStreak = 0;
      }
      if (ms > downMs) {
        slowRun += 1;
        slowRunMs += ms;
      } else {
        slowRun = 0;
        slowRunMs = 0;
      }
      if (ms < upMs) {
        fastRun += 1;
        fastRunMs += ms;
      } else {
        fastRun = 0;
        fastRunMs = 0;
      }

      const slow = slowStreak >= STEP_DOWN_AFTER || (slowRun >= MIN_TIMED_STREAK && slowRunMs >= (floor ? FLOOR_DOWN_AFTER_MS : STEP_DOWN_AFTER_MS));
      if (slow && scale > MIN_SCALE) {
        if (sinceStepUpMs !== Infinity) {
          patience = Math.min(MAX_PATIENCE, patience * 2);
          failed = scale;
        }
        sinceStepUpMs = Infinity;
        const steps = floor && slowRun > 0 && slowRunMs / slowRun > UNDER_FLOOR_MS ? 2 : 1;
        scale = Math.max(MIN_SCALE, scale - SCALE_STEP * steps);
        restart();
        return true;
      }
      const wait = scale + SCALE_STEP > failed - SCALE_STEP / 2 ? patience : 1;
      const fast = fastStreak >= STEP_UP_AFTER * wait || (fastRun >= MIN_TIMED_STREAK && fastRunMs >= STEP_UP_AFTER_MS * wait);
      if (fast && scale < 1) {
        scale = Math.min(1, scale + SCALE_STEP);
        sinceStepUpMs = 0;
        restart();
        return true;
      }
      return false;
    },
    getScale: () => scale,
  };
}
