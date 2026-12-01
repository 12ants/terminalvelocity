/**
 * The ball's stamina: what a climb spends, and what items extend.
 *
 * Pure and stepped by the runtime's fixed tick, like busLifecycle: every function takes
 * the state and returns the next one, and a state that has nothing left to do (full, not
 * climbing) is returned as itself, so the steady state allocates nothing per tick.
 *
 * The maximum and the collected items are saved between sessions (staminaSave.ts); the
 * current stamina is not, and a session starts full.
 */
import { BALL } from '@/game/gameplayConfig';

export interface StaminaState {
  current: number;
  max: number;
  /** Seconds since the last tick spent climbing. Regeneration waits on it. */
  sinceClimb: number;
}

export function createStamina(max: number = BALL.stamina.base): StaminaState {
  return { current: max, max, sinceClimb: Number.POSITIVE_INFINITY };
}

/**
 * One tick. A climbing tick drains; any other tick counts towards the regeneration delay
 * and, past it, refills. The delay is honoured inside the tick it ends in, so how much a
 * second of rest gives back does not depend on the tick length.
 */
export function stepStamina(state: StaminaState, climbing: boolean, dt: number): StaminaState {
  if (climbing) {
    return {
      current: Math.max(0, state.current - BALL.stamina.climbDrainPerSecond * dt),
      max: state.max,
      sinceClimb: 0,
    };
  }
  if (state.current >= state.max) return state;
  const sinceClimb = state.sinceClimb + dt;
  const resting = Math.min(dt, sinceClimb - BALL.stamina.regenDelaySeconds);
  if (resting <= 0) return { current: state.current, max: state.max, sinceClimb };
  return {
    current: Math.min(state.max, state.current + BALL.stamina.regenPerSecond * resting),
    max: state.max,
    sinceClimb,
  };
}

/**
 * Whether this tick may climb. Starting needs the threshold; carrying on needs only
 * something left. The gap between the two is what makes a ball that ran dry drop and stay
 * dropped until it has rested, instead of catching the wall again on the next tick's
 * trickle of regeneration.
 */
export function canClimb(state: StaminaState, alreadyClimbing: boolean): boolean {
  return alreadyClimbing ? state.current > 0 : state.current >= BALL.stamina.climbStartThreshold;
}

/** An item: the maximum grows by the bonus, up to the cap, and the bar refills to it. */
export function collectStaminaItem(state: StaminaState): StaminaState {
  const max = Math.min(BALL.stamina.cap, state.max + BALL.stamina.itemBonus);
  return { current: max, max, sinceClimb: state.sinceClimb };
}

/** Which notch of the meter `current` is on — see BALL.stamina.meterStep. */
export function meterStep(current: number): number {
  return Math.floor(current / BALL.stamina.meterStep);
}

/** What the HUD is told: stamina in whole points, and what the ball is doing. */
export interface StaminaReading {
  current: number;
  max: number;
  balled: boolean;
  climbing: boolean;
}

export function staminaReading(state: StaminaState, balled: boolean, climbing: boolean): StaminaReading {
  return { current: Math.round(state.current), max: Math.round(state.max), balled, climbing };
}

/**
 * Whether `next` is worth a push to the HUD after `last`: a new notch, a new maximum, or
 * the ball starting or stopping. Anything finer is a re-render nobody can see.
 */
export function staminaReadingChanged(
  last: StaminaReading | null,
  state: StaminaState,
  balled: boolean,
  climbing: boolean,
): boolean {
  if (!last) return true;
  return last.balled !== balled
    || last.climbing !== climbing
    || last.max !== Math.round(state.max)
    || meterStep(last.current) !== meterStep(Math.round(state.current));
}

/** Told to the HUD when an item is collected: the new maximum, and whether it grew or the
 * cap had already been reached and the item only refilled the bar. `key` is the item's id
 * (itemCellKey), which App saves so the item stays collected across reloads
 * (staminaSave.ts). */
export interface StaminaPickup {
  max: number;
  grew: boolean;
  key: number;
}

/** What a pickup announces: the new maximum, or, once the cap is reached, the refill. */
export function pickupLine(pickup: StaminaPickup): string {
  return pickup.grew ? `STAMINA UP · MAX ${pickup.max}` : 'STAMINA REFILLED';
}
