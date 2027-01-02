/**
 * Finding the way back when auto drive is lost: a new road route from where the vehicle is
 * to the destination it was driving to, asked of the same planner the map uses. The planner
 * fetches road data and is asynchronous, and the vehicle stands braked while it answers;
 * this keeps the one request in flight, drops an answer that arrives after the drive it was
 * asked for has ended, and caps how often one drive may ask.
 *
 * The planner is passed in, so the tests drive it without the network.
 */
import type { BusRouteResult } from './busCorridor';
import type { LngLat } from '@/world/types';

/** Re-routes one drive may ask for. A place the planner keeps routing through and the
 * vehicle keeps losing (a road the physics cannot climb, a junction it overshoots) would
 * otherwise have it stop, ask and set off again for good. */
export const MAX_REROUTES = 3;

/** `heading` is the way the vehicle points as it asks, radians. */
export type RouteResolver = (
  start: LngLat, destination: LngLat, signal: AbortSignal, heading: number,
) => Promise<BusRouteResult>;

export type RerouteRequest = 'asking' | 'already-asking' | 'out-of-tries';

export interface AutoDriveRerouter {
  /** Asks for a route from `from`, facing `heading`, to `destination`, unless one is in flight already or the
   * drive has used its tries. `onAnswer` hears the planner's result, once, unless `reset`
   * comes first. */
  request(from: LngLat, heading: number, destination: LngLat, onAnswer: (result: BusRouteResult) => void): RerouteRequest;
  readonly pending: boolean;
  /** A new drive, or none: drops any answer still to come and gives the tries back. */
  reset(): void;
}

export function createAutoDriveRerouter(resolve: RouteResolver): AutoDriveRerouter {
  let controller: AbortController | null = null;
  let tries = 0;
  return {
    request(from, heading, destination, onAnswer) {
      if (controller) return 'already-asking';
      if (tries >= MAX_REROUTES) return 'out-of-tries';
      tries += 1;
      const mine = new AbortController();
      controller = mine;
      const answer = (result: BusRouteResult) => {
        // Reset since, or superseded: the drive this was asked for is gone.
        if (mine.signal.aborted || controller !== mine) return;
        controller = null;
        onAnswer(result);
      };
      resolve(from, destination, mine.signal, heading).then(answer, () => answer({ ok: false, reason: 'fetch-failed' }));
      return 'asking';
    },
    get pending() {
      return controller !== null;
    },
    reset() {
      controller?.abort();
      controller = null;
      tries = 0;
    },
  };
}
