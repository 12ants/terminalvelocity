import type { LocalPoint } from '@/world/types';

/** Metres the point ahead must drift from the last stream's before a restream is due. */
export const STREAM_RESTREAM_DISTANCE = 520;
/**
 * Metres the player must be from where they were at the last restream before the next.
 * The point the stream is centred on lies 420 m and more ahead, so turning round on the
 * spot swings it over 800 m: without this a U-turn, or laps of a block, replaced the whole
 * world while the player stayed inside the one already built. Under the 520 m a straight
 * drive covers between restreams, so that drive streams as often as it did; over the
 * 283 m diagonal of a 200 m block, so lapping one never does.
 */
const RESTREAM_MIN_TRAVEL = 300;
/**
 * Metres from the last snapshot's centre past which a restream goes ahead however little
 * the player travelled: well inside the 1200 m its roads are drawn to, so a player who
 * turns and then drives off is never let reach its edge on the travel rule's account.
 */
export const RESTREAM_COVERAGE_SAFE = 700;

export interface RestreamState {
  /** The point ahead the last restream was decided on. */
  anchor: LocalPoint;
  /** Where the player was when it was, or null before the first. */
  position: LocalPoint | null;
  /** The centre the last snapshot was loaded round, or null before the first. */
  centre: LocalPoint | null;
}

const distance = (a: LocalPoint, b: LocalPoint) => Math.hypot(a.x - b.x, a.z - b.z);

/** Whether the world should be streamed afresh for a player at `position` looking at `focus`. */
export function shouldRestream(state: RestreamState, position: LocalPoint, focus: LocalPoint): boolean {
  if (distance(focus, state.anchor) <= STREAM_RESTREAM_DISTANCE) return false;
  if (!state.position || !state.centre) return true;
  if (distance(position, state.position) >= RESTREAM_MIN_TRAVEL) return true;
  return distance(position, state.centre) > RESTREAM_COVERAGE_SAFE;
}

/**
 * Metres a player at `position`, looking at `focus`, has yet to go before a restream is due,
 * if they keep on as they are going. 0 when it is due.
 */
export function metresToRestream(state: RestreamState, position: LocalPoint, focus: LocalPoint): number {
  const drift = STREAM_RESTREAM_DISTANCE - distance(focus, state.anchor);
  const travel = state.position && state.centre
    ? Math.min(RESTREAM_MIN_TRAVEL - distance(position, state.position), RESTREAM_COVERAGE_SAFE - distance(position, state.centre))
    : 0;
  return Math.max(0, drift, travel);
}

/**
 * Seconds before a restream that its snapshot is loaded in advance. Reading a snapshot's
 * tiles takes a phone a few seconds, and handing it over is work on the main thread.
 *
 * Loaded as soon as the last restream was over, it was loaded again each second the player
 * had turned: six worlds in the first eight seconds of a walk, a fifth of all the script a
 * frame ran, for a restream a minute off. From 26 m/s on this is still as soon as that.
 */
const PRELOAD_LEAD_SECONDS = 20;
/** Metres a second the player must be travelling before the snapshot ahead is preloaded. */
const PRELOAD_MIN_SPEED = 2;
/** Metres the point to preload must move from the last preloaded before it is loaded anew:
 * within what a restream takes for its own (PRELOAD_SNAP_DISTANCE), with room to drift on. */
const PRELOAD_DRIFT = 120;

/** Whether the snapshot round `predicted` should be loaded now, `metres` before its restream.
 * Not in the middle of a turn, when it is another place than at the last check, `before`. */
export function shouldPreload(
  metres: number, speed: number, predicted: LocalPoint, before: LocalPoint | null, preloaded: LocalPoint | null,
): boolean {
  if (speed < PRELOAD_MIN_SPEED || metres > speed * PRELOAD_LEAD_SECONDS) return false;
  if (!before || distance(predicted, before) > PRELOAD_DRIFT) return false;
  return !preloaded || distance(predicted, preloaded) > PRELOAD_DRIFT;
}
