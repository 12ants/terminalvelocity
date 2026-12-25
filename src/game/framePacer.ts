/**
 * Holds the frame rate even.
 *
 * A screen shows a frame only as it refreshes. A game that needs 20 ms a frame on a 60 Hz
 * screen is shown for one refresh, then two, then one: 45 frames a second by the counter, and
 * a stutter to the eye, since the world moves on evenly and the pictures of it do not. So
 * when frames keep missing their refresh the pacer has each shown for two of them, or three,
 * and draws none in between: fewer frames, all of them as long. The refreshes left over go to
 * building the world.
 *
 * It tries the faster pace again now and then, and longer and longer apart while that fails,
 * as each try is a second or so of the stutter.
 */

/** Milliseconds over which frames are counted before the pace is changed. Shorter, a piece of
 * the world coming in was taken for the pace being too fast. */
export const PACE_WINDOW_MS = 2_500;
/** And while a faster pace is tried. */
export const PACE_TRIAL_MS = 1_000;
/** Share of frames late at which a pace is too fast, and under which a faster one is tried. */
const TOO_LATE = 0.2;
const SELDOM_LATE = 0.05;
/** Milliseconds until a faster pace is tried again, doubled by each try that fails. Going back
 * and forth between two paces is a stutter of its own. */
export const FIRST_TRY_MS = 15_000;
const LAST_TRY_MS = 240_000;
/** A pace kept this long after it was tried was no failure: something else has come up. */
const KEPT_MS = 40_000;
/** The longest a frame is held, milliseconds: twenty a second. The game is not slowed down
 * beyond that, however uneven it is. */
const LONGEST_MS = 51;
/** The slowest screen there is. One whose refreshes are never seen, as every frame takes
 * longer, is taken for this. */
const SLOWEST_REFRESH_MS = 1000 / 60;
const FASTEST_REFRESH_MS = 1000 / 165;
/** Refreshes looked at to tell the screen's pace. */
const REFRESHES = 40;
/** A gap this long is a hidden tab or a load, not a slow frame. */
const BREAK_MS = 1_000;

export interface FramePacer {
  /** Asked at every refresh, at `now` milliseconds: whether a frame is to be drawn at this
   * one. Always, while not `on`. */
  due(now: number, on: boolean): boolean;
  /** Refreshes each frame is shown for. */
  hold(): number;
}

export function createFramePacer(): FramePacer {
  let hold = 1;
  let refresh = SLOWEST_REFRESH_MS;
  let gaps: number[] = [];
  let refreshedAt = -Infinity;
  let drawnAt = -Infinity;
  let windowAt = 0;
  let frames = 0;
  let late = 0;
  let trying = false;
  let tryAfter = FIRST_TRY_MS;
  let tryAt = 0;
  let triedAt = -Infinity;

  const count = (now: number) => {
    windowAt = now;
    frames = 0;
    late = 0;
  };

  const measure = (gap: number) => {
    gaps.push(gap);
    if (gaps.length < REFRESHES) return;
    // The short ones: a refresh is never early, and often missed.
    const shortest = gaps.sort((a, b) => a - b)[Math.floor(REFRESHES / 10)];
    gaps = [];
    const next = Math.min(SLOWEST_REFRESH_MS, Math.max(FASTEST_REFRESH_MS, shortest));
    if (Math.abs(next - refresh) < refresh * 0.1) return;
    hold = Math.max(1, Math.round((hold * refresh) / next));
    refresh = next;
  };

  const judge = (now: number) => {
    if (now - windowAt < (trying ? PACE_TRIAL_MS : PACE_WINDOW_MS) || !frames) return;
    const share = late / frames;
    if (share > TOO_LATE) {
      tryAfter = now - triedAt < KEPT_MS ? Math.min(LAST_TRY_MS, tryAfter * 2) : FIRST_TRY_MS;
      triedAt = -Infinity;
      if ((hold + 1) * refresh <= LONGEST_MS) hold += 1;
      trying = false;
      tryAt = now + tryAfter;
    } else if (trying) {
      trying = false;
      tryAt = now + tryAfter;
    } else if (hold > 1 && share < SELDOM_LATE && now >= tryAt) {
      hold -= 1;
      trying = true;
      triedAt = now;
    }
    count(now);
  };

  return {
    due(now, on) {
      const gap = now - refreshedAt;
      refreshedAt = now;
      if (!on || gap > BREAK_MS) {
        if (!on) hold = 1;
        trying = false;
        drawnAt = now;
        count(now);
        return true;
      }
      if (gap > 0) measure(gap);
      const shown = now - drawnAt;
      if (shown < (hold - 0.5) * refresh) return false;
      drawnAt = now;
      frames += 1;
      if (shown > (hold + 0.5) * refresh) late += 1;
      judge(now);
      return true;
    },
    hold: () => hold,
  };
}
