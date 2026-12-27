/**
 * What the player has to do now, read off the story's flags: the list behind Objectives in
 * the menu. An objective with a place has a finder, which is Look for's (LedPlace).
 */
import { KAKNASTORNET, type LedPlace } from '@/game/lookFor';
import { GPS_FOUND_FLAG } from './gpsPickup';

/** Set once the opening ride has the player aboard. */
export const BOARDED_FLAG = 'opening:boarded';
/** Set once the driver has sent the player for the GPS. */
export const GPS_ERRAND_FLAG = 'errand:buy-gps';

export interface Objective {
  id: string;
  title: string;
  detail: string;
  /** Where it is done, when that is a place to be led to. */
  place?: LedPlace;
  done: boolean;
}

interface ObjectiveEntry extends Omit<Objective, 'done'> {
  /** The flag that gives it. */
  from: string;
  /** The flag that does it. */
  until: string;
  /** A flag after which it can no longer be done, so it is not listed. */
  unless?: string;
}

const OBJECTIVES: readonly ObjectiveEntry[] = [
  {
    id: 'driver', title: 'Talk to the bus driver', detail: 'He is at the front of the bus.',
    from: BOARDED_FLAG, until: GPS_ERRAND_FLAG, unless: 'opening:left-bus',
  },
  {
    id: 'gps', title: 'Get a GPS at Kaknästornet', detail: 'The tall tower north of the bus road. It is by the entrance.',
    from: GPS_ERRAND_FLAG, until: GPS_FOUND_FLAG, place: KAKNASTORNET,
  },
];

/** The objectives given so far, in the story's order. */
export function objectivesFor(flags: readonly string[]): Objective[] {
  return OBJECTIVES
    .map(({ from, until, unless, ...objective }) => {
      const done = flags.includes(until);
      const given = done || (flags.includes(from) && !(unless && flags.includes(unless)));
      return given ? { ...objective, done } : null;
    })
    .filter((objective) => objective !== null);
}
