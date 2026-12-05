/**
 * User Timing marks for the first world's load, so each stage of it can be read off the
 * browser's performance timeline (DevTools' Performance panel, or
 * `performance.getEntriesByName('terminal-velocity:load')` from a script) rather than guessed at from
 * byte counts. Only the first, curtained load is marked: streams replace the world every
 * few seconds, and marking each would grow the timeline for the whole session.
 */

/** In the order they happen. `data` is the snapshot resolved (precomputed area or tiles,
 * with its ground when Hills asks for it); `ground` is its ground in the scene, with the rest
 * filling in over it; `built` is the whole world on screen behind the curtain. */
export type LoadStage = 'start' | 'data' | 'ground' | 'built' | 'warmup-start' | 'warmup-done';

export const LOAD_MARK_PREFIX = 'terminal-velocity:load:';
export const LOAD_MEASURE = 'terminal-velocity:load';

/** Timing is a diagnostic: a missing or refusing Performance API never fails a load. */
export function markLoadStage(stage: LoadStage): void {
  try {
    performance.mark(`${LOAD_MARK_PREFIX}${stage}`);
    if (stage === 'built') {
      performance.measure(LOAD_MEASURE, `${LOAD_MARK_PREFIX}start`, `${LOAD_MARK_PREFIX}built`);
    }
  } catch {
    // No Performance API, or `built` without a `start` mark (a test, a disposed runtime).
  }
}
