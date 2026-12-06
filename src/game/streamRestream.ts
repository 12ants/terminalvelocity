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
export const RESTREAM_MIN_TRAVEL = 300;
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
