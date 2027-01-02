/**
 * Frame-time-adaptive render budget: watches a rolling average frame time and, when
 * it's sustainedly slow, produces a 0..1 scale the renderer pulls its
 * building-related caps inward by (facade instance count, building draw distance,
 * street-light count — see threeWorld.ts's setRenderBudgetScale). Scales back up once
 * frame time recovers. This sits *below* the user's chosen RENDER_QUALITY tier: it
 * only ever narrows what that tier allows, never widens past it — scale 1 reproduces
 * the tier exactly.
 *
 * Down in a second or two, up after a quarter of a minute at the least, and half a minute,
 * then longer each time, for a level that was already too slow: every move rebuilds the near
 * buildings, which is a hitch and a change of picture of its own. Never the resolution, which is
 * the player's (RenderOptions.resolution). A
 * drive through the city moved between 40 and 85% all the way (speed test of 2026-12-26), so it rather stays a
 * little lower than it could.
 *
 * With automatic quality at When slow it is a floor instead ('floor'): the player's settings
 * stand until the game is under some twenty frames a second. 'none' never lowers anything.
 */
export type BudgetAim = 'smooth' | 'floor' | 'none';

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
/** The floor's, either side of the rates the frame pacer holds a slow game at (framePacer.ts):
 * one held at 20 a second is lowered until it can be held at 30, and only one that is held at
 * 30 has anything to spare. */
const FLOOR_DOWN_FRAME_MS = 1000 / 22;
const FLOOR_UP_FRAME_MS = 1000 / 28;
/** Frames this long are under the floor already, and lose two levels at once. */
const UNDER_FLOOR_MS = 95;
/** Consecutive *sampled* (not necessarily consecutive real) frames the rolling average
 * must stay past a threshold before the scale actually moves. */
const STEP_DOWN_AFTER = 45;
/**
 * The same streak in time, for a machine too slow for the frame counts: at 3 fps, 45
 * frames was 15 s a step, and the steps a software-rendered Nacka needed to reach its
 * level took a minute after the curtain lifted, all of it at a third of the frame rate it
 * settled at. Counted only over frames that are past the threshold themselves, not over a
 * rolling average one stall holds past it for a whole window, and over a few frames at
 * least, so a single long frame never moves the scale.
 */
const STEP_DOWN_AFTER_MS = 1_500;
const FLOOR_DOWN_AFTER_MS = 1_300;
const MIN_TIMED_STREAK = 6;
/** Time on end with headroom before a step up, in time alone: 180 frames was three seconds
 * at 60 a second. */
const STEP_UP_AFTER_MS = 15_000;
/** What a millisecond without headroom takes off that time. Taking all of it, one long frame
 * started the wait over, and every drive has one oftener than each 15 s: the speed tests of
 * 2026-12-27 are at 35% from end to end, the woods at 36 frames a second included. */
const SLOW_WEIGHT = 3;
/** The most a single frame counts for in that, so that a stall is a stall however long. */
const LONGEST_COUNTED_MS = 250;
/** The same before going back to a level that was too slow, doubled each time it is again
 * (up to MAX_PATIENCE times). A slide to the lowest in the first seconds of play counts
 * every level it passed as too slow, so at a minute each it was three until full again.
 * Forgotten once the level has held for as long as it waited. */
const RETRY_AFTER_MS = 30_000;
const MAX_PATIENCE = 16;
/** Few and far apart, so that one move is enough to help. The last is what
 * resolveEffectiveRenderQuality takes at the least; 0.7 is without the bloom, and 0.5 with
 * the smaller shadow maps. */
const LEVELS = [1, 0.7, 0.5, 0.35] as const;

export function createRenderBudget(): RenderBudget {
  const samples: number[] = [];
  let sum = 0;
  let level = 0;
  let aim: BudgetAim = 'smooth';
  let slowStreak = 0;
  /** Frames on end each past the slow threshold, in frames and in their milliseconds. */
  let slowRun = 0;
  let slowRunMs = 0;
  /** Milliseconds with the average under the fast threshold, less those over it (SLOW_WEIGHT). */
  let fastMs = 0;
  /** The lowest level that was too slow, or -1, and how many times longer than usual the next
   * try at it waits. */
  let failed = -1;
  let patience = 1;
  /** Time spent at or above `failed` since it was last tried. */
  let heldMs = 0;

  /** After a step the window still holds the frames from before it, which at a few frames
   * a second would be read as the new scale's for seconds and step again on their account. */
  const restart = () => {
    samples.length = 0;
    sum = 0;
    slowStreak = 0;
    slowRun = 0;
    slowRunMs = 0;
    fastMs = 0;
  };

  const reset = () => {
    const changed = level !== 0;
    level = 0;
    failed = -1;
    patience = 1;
    heldMs = 0;
    restart();
    return changed;
  };

  return {
    sample(dtSeconds, nextAim = 'smooth') {
      if (nextAim !== aim) {
        aim = nextAim;
        return reset();
      }
      if (aim === 'none') return false;
      const floor = aim === 'floor';
      const downMs = floor ? FLOOR_DOWN_FRAME_MS : STEP_DOWN_FRAME_MS;
      const upMs = floor ? FLOOR_UP_FRAME_MS : STEP_UP_FRAME_MS;
      const ms = Math.max(0, dtSeconds) * 1000;
      samples.push(ms);
      sum += ms;
      if (samples.length > SAMPLE_WINDOW) sum -= samples.shift()!;
      const average = sum / samples.length;
      if (failed >= 0 && level <= failed) {
        heldMs += ms;
        if (heldMs > RETRY_AFTER_MS * patience) {
          // Nothing is known of the one above it but that it was too slow once.
          failed = level - 1;
          patience = 1;
          heldMs = 0;
        }
      }

      slowStreak = average > downMs ? slowStreak + 1 : 0;
      const counted = Math.min(ms, LONGEST_COUNTED_MS);
      fastMs = average < upMs ? fastMs + counted : Math.max(0, fastMs - SLOW_WEIGHT * counted);
      if (ms > downMs) {
        slowRun += 1;
        slowRunMs += ms;
      } else {
        slowRun = 0;
        slowRunMs = 0;
      }

      const slow = slowStreak >= STEP_DOWN_AFTER
        || (slowRun >= MIN_TIMED_STREAK && slowRunMs >= (floor ? FLOOR_DOWN_AFTER_MS : STEP_DOWN_AFTER_MS));
      if (slow && level < LEVELS.length - 1) {
        patience = failed >= 0 && level <= failed ? Math.min(MAX_PATIENCE, patience * 2) : 1;
        failed = level;
        const steps = floor && slowRun > 0 && slowRunMs / slowRun > UNDER_FLOOR_MS ? 2 : 1;
        level = Math.min(LEVELS.length - 1, level + steps);
        restart();
        return true;
      }
      if (level > 0 && fastMs >= (level - 1 <= failed ? RETRY_AFTER_MS * patience : STEP_UP_AFTER_MS)) {
        level -= 1;
        heldMs = 0;
        restart();
        return true;
      }
      return false;
    },
    getScale: () => LEVELS[level],
  };
}
