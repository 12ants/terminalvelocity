/**
 * What a collision does to a vehicle, to the people in it, and to a walker a vehicle runs
 * into. Pure numbers, so every page reckons a crash the same way: each client works out
 * only what happened to its own player and its own vehicle (the friendly-fire rule), from
 * the impacts its own physics reports (world.ts's onImpact).
 */

export const CRASH = {
  /** Change of speed, m/s, a vehicle shrugs off: a nudge into a kerb post or a parking
   * bump at a jog's pace (about 20 km/h) dents nothing. */
  safeSpeed: 6,
  /** Hit points off the vehicle per m/s past that. A head-on into a wall at 20 m/s (72
   * km/h) is 84, a sedan's 150 in two. */
  hpPerMps: 6,
  /** The change of speed past which the people inside are hurt too, and how much per m/s:
   * a 25 m/s wall is 39 off a player's 100. */
  hurtSpeed: 12,
  hurtPerMps: 3,
  /** Seconds after a crash in which another counts for nothing: one hit lasts several
   * steps of contact, and a car wedged against a wall must not be ground down by it. */
  cooldown: 0.4,
  /** What being in a vehicle when it is wrecked costs, on top of the crash that did it. */
  wreckHurt: 35,
} as const;

export const STRIKE = {
  /** Speed, m/s, a vehicle passes a walker at without hurting them: a car creeping through
   * a car park nudges people aside. The peers' cars are drawn from delayed snapshots, so
   * their speeds are estimates; this leaves room for that. */
  safeSpeed: 5,
  /** Hit points off a walker per m/s past it: 15 m/s (54 km/h) is 70, 20 m/s a knock-down. */
  hpPerMps: 7,
  /** Seconds before the same vehicle can hurt the same walker again. */
  cooldown: 1,
} as const;

/**
 * How much of a closing speed the body with `selfInvMass` takes as its own change of speed:
 * the other's share of the pair's mass. A wall (inverse mass 0) gives it all; a walker a
 * car hits gives the car a sliver. A body that cannot move (inverse mass 0) takes none.
 */
export function impactShare(selfInvMass: number, otherInvMass: number): number {
  if (!(selfInvMass > 0)) return 0;
  return selfInvMass / (selfInvMass + Math.max(0, otherInvMass));
}

/** Hit points a vehicle loses to a change of speed of `deltaV` m/s. */
export function crashVehicleDamage(deltaV: number): number {
  return Math.max(0, deltaV - CRASH.safeSpeed) * CRASH.hpPerMps;
}

/** Hit points each person inside loses to the same. */
export function crashOccupantHurt(deltaV: number): number {
  return Math.max(0, deltaV - CRASH.hurtSpeed) * CRASH.hurtPerMps;
}

/** Hit points a walker loses to a vehicle meeting them at `speed` m/s. */
export function strikeDamage(speed: number): number {
  return Math.max(0, speed - STRIKE.safeSpeed) * STRIKE.hpPerMps;
}

/**
 * Remembers when each thing was last hurt, so a contact that lasts several steps counts
 * once. Keys are whatever names the hurt pair: a vehicle id, a peer's solid.
 */
export interface Cooldowns {
  /** Whether `key` may be hurt at `now` (seconds, the simulation clock), and if so marks it. */
  take(key: string, now: number, cooldown: number): boolean;
  clear(): void;
}

export function createCooldowns(): Cooldowns {
  const last = new Map<string, number>();
  return {
    take(key, now, cooldown) {
      const at = last.get(key);
      // A clock that went backwards (a reload, a restored save) starts over rather than
      // waiting out a cooldown measured from the future.
      if (at !== undefined && now >= at && now - at < cooldown) return false;
      last.set(key, now);
      return true;
    },
    clear() {
      last.clear();
    },
  };
}
