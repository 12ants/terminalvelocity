/**
 * The pill's and the blob's jump-climb (forward + jump at a marked surface: a building
 * edge, a tree trunk), written once for both walker blocks in terminalVelocityRuntime.
 *
 * It spends the same stamina as the ball (stamina.ts), on the same terms: starting needs
 * the threshold, carrying on needs something left, and running dry drops the climber. It
 * used to be free, which made the ball's stamina pointless for anything a walker could
 * reach by jumping; it stays limited to marked surfaces and CHARACTER.maxClimbHeight,
 * which is what still sets it apart from the ball's any-surface climb.
 */
import { CHARACTER } from '@/game/gameplayConfig';
import { canClimb, type StaminaState } from './stamina';

export interface WalkerVertical {
  verticalVelocity: number;
  grounded: boolean;
}

/**
 * Whether this tick may try to climb: the walker asked (forward + jump, not swimming) and
 * stamina allows it. Gating the attempt itself, not just the rise, is what makes a
 * climber that cannot pay simply blocked by the face, the way the ball is.
 */
export function walkerMayClimb(asked: boolean, stamina: StaminaState, wasClimbing: boolean): boolean {
  return asked && canClimb(stamina, wasClimbing);
}

/**
 * One climbing tick, given the top of what the walker is pressed against: rise at
 * CHARACTER.climbSpeed towards it, capped CHARACTER.maxClimbHeight above the ground under
 * the walker. Writes the vertical state in place (no allocation per tick) and returns the
 * new feet height. Every tick on the face drains stamina, holding on at the cap included,
 * so hanging at 6 m is not a free rest.
 */
export function climbWalker(vertical: WalkerVertical, y: number, climbTop: number, groundY: number, dt: number): number {
  const target = Math.min(climbTop, groundY + CHARACTER.maxClimbHeight);
  const next = Math.min(y + CHARACTER.climbSpeed * dt, target);
  vertical.verticalVelocity = 0;
  vertical.grounded = next >= target - 0.02;
  return next;
}

/** Which way is into the face being climbed, as a unit vector in xz. */
export interface ClimbFace {
  x: number;
  z: number;
}

/**
 * How far a walker that tops out is carried over the lip: its own radius, so its centre is
 * over the top, and a margin, so the footing under its centre (footingAboveGround) finds it.
 */
export const TOP_OUT_REACH = CHARACTER.radius + 0.1;

/**
 * Notes which way the face is from how far the resolve pushed the walker back out of it
 * this tick. Written in place, once per climbing tick. Left as it was when nothing pushed
 * (a climb that only grazed the face), so a top-out still has a direction.
 */
export function noteClimbFace(face: ClimbFace, desiredX: number, desiredZ: number, resolvedX: number, resolvedZ: number): void {
  const dx = desiredX - resolvedX;
  const dz = desiredZ - resolvedZ;
  const length = Math.hypot(dx, dz);
  if (length < 1e-6) return;
  face.x = dx / length;
  face.z = dz / length;
}

/**
 * Whether this is the tick a climb tops out in: last tick was on the face, and what is left
 * of it is low enough to mantle. Held at the face, the walker's centre is still a radius
 * short of the edge here, and the tick after its body clears the top it is standing on
 * nothing and drops back to the street. Carried over the lip by TOP_OUT_REACH, it stands
 * on the roof by the edge it climbed.
 */
export function topsOut(wasClimbing: boolean, climbTop: number | null, mantleTop: number | null): boolean {
  return wasClimbing && climbTop === null && mantleTop !== null;
}
