import type { LocalPoint } from './types';

const MIN_LOOK_AHEAD_METERS = 180;
/** The next restream's centre ahead of a player at full boost: the 420 m look-ahead, the
 * most lead (MAX_STREAM_LEAD_METERS) and the 520 m still to go before it is asked for. */
const MAX_LOOK_AHEAD_METERS = 1_700;

export function predictStreamCenter(
  position: LocalPoint,
  heading: number,
  lookAheadMeters = 360,
): LocalPoint {
  if (![position.x, position.z, heading, lookAheadMeters].every(Number.isFinite)) {
    return { ...position };
  }
  const distance = Math.min(
    MAX_LOOK_AHEAD_METERS,
    Math.max(MIN_LOOK_AHEAD_METERS, lookAheadMeters),
  );
  return {
    x: clean(position.x + Math.sin(heading) * distance),
    z: clean(position.z + Math.cos(heading) * distance),
  };
}

function clean(value: number): number {
  const rounded = Math.round(value * 1e9) / 1e9;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * Seconds of a fast player's travel that the world ahead is built for in advance: about
 * what a streamed snapshot takes to build and go in at speed, 2.5-3.5 s at 100-150 m/s
 * on the way into town and 5-6 s in the city centre (`pnpm perf:stream`). Built round
 * where the player was, a snapshot went in with them most of the way to the edge of its
 * roads, and the fog showed where they stopped. Counted from STREAM_LEAD_FROM_SPEED, so
 * the lead grows from nothing rather than jumping in.
 */
export const STREAM_LEAD_SECONDS = 7;
/** The most of it: 1200 m of roads round the centre (MAX_TERRAIN_DRAW_DISTANCE), less
 * this, still reaches past the default 450 m sight line behind a player who brakes and
 * turns round before the next world is in. */
export const MAX_STREAM_LEAD_METERS = 650;
/** Below this, a car through town: the world is built round the player as it always was. */
const STREAM_LEAD_FROM_SPEED = 15;

/** Metres ahead of a player travelling at `speed` m/s that the world being asked for or
 * built now should be centred. */
export function streamLeadMeters(speed: number): number {
  if (!(speed > STREAM_LEAD_FROM_SPEED)) return 0;
  return Math.min(MAX_STREAM_LEAD_METERS, (speed - STREAM_LEAD_FROM_SPEED) * STREAM_LEAD_SECONDS);
}
