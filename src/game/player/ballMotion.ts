/**
 * The ball either on-foot body curls into while crouch is held: when it may, how it moves
 * for one tick, how it spins, and how the pill or blob shrinks into it.
 *
 * Shared by the pill's and the blob's movement blocks in terminalVelocityRuntime, which used to grow
 * one near-copy of every on-foot feature each. Here it is written once, against the three
 * questions it has to ask the world (BallWorld), so it runs in a test against a physics
 * world with nothing else of the game in it.
 */
import { BALL, CHARACTER, PLAYER_FORMS } from '@/game/gameplayConfig';
import { canClimb, type StaminaState } from './stamina';
import type { CharacterMoveResult } from '@/physics/characterController';

/**
 * Whether crouch curls the body up this tick. Only the two on-foot forms have a ball, and
 * neither curls up aboard a bus, where the saloon floor is not a surface it could roll on,
 * nor while swimming: a ball that sank to the bed would roll along the bottom of the
 * harbour.
 */
export function wantsBall(crouch: boolean, onFootForm: boolean, insideBus: boolean, swimming: boolean): boolean {
  return PLAYER_FORMS.ball && crouch && onFootForm && !insideBus && !swimming;
}

/** Rolling pace, m/s, for the throttle the tank layout gives: reversing at the walkers'
 * own 0.55 of it. */
export function ballPace(boost: boolean, throttle: number): number {
  return (boost ? BALL.boostSpeed : BALL.rollSpeed) * (throttle < 0 ? 0.55 : 1);
}

export interface BallBody {
  /** Feet, which for the ball is the bottom of the sphere. */
  x: number;
  y: number;
  z: number;
  verticalVelocity: number;
  grounded: boolean;
  /** Whether the last tick went up a wall: it decides what carrying on needs (canClimb). */
  climbing: boolean;
}

/** What the ball asks of the world, bound once by the runtime to its physics world. */
export interface BallWorld {
  /** The horizontal move against buildings and props, at the ball's own collider, with any
   * blocking surface climbable (resolveCharacterMovement with 'any'). */
  move(feetY: number, x: number, z: number, attemptClimb: boolean): CharacterMoveResult;
  /** Height of whatever a body with its feet at `feetY` stands on at (x, z): ground,
   * roofs and the tops of colliders. */
  surfaceAt(x: number, z: number, feetY: number): number;
  /** The highest the ball may rise to from `previousY` before its top hits something. */
  ceiling(x: number, z: number, previousY: number, desiredY: number): number;
}

interface BallStep extends BallBody {
  /** Metres gone up a wall or a ledge this tick. The ball spins going up as it does going
   * along, so this counts towards the roll (rollAdvance). */
  risen: number;
}

/**
 * One fixed tick of the ball, from where it is to where its pace wanted it to go.
 *
 * Pushing into anything that blocks, with stamina to spare, it spins up it at
 * BALL.climbSpeed; let go, or run dry, and it drops under gravity. At the top the last
 * stretch of the wall is a ledge low enough to mantle, which it hops without stamina and
 * rolls on from, onto whatever the world says is underfoot there. Every other tick it rolls
 * along the surface, follows it down small drops, and falls off big ones.
 */
export function stepBallMotion(
  body: BallBody,
  desiredX: number,
  desiredZ: number,
  pushing: boolean,
  stamina: StaminaState,
  world: BallWorld,
  dt: number,
): BallStep {
  const moved = world.move(body.y, desiredX, desiredZ, pushing && canClimb(stamina, body.climbing));
  let x = moved.x;
  let z = moved.z;
  let groundY = world.surfaceAt(x, z, body.y);
  if (moved.mantleTop !== null) groundY = Math.max(groundY, moved.mantleTop);

  let y = body.y;
  let verticalVelocity = body.verticalVelocity;
  let grounded = body.grounded;
  let climbing = false;
  let hopping = false;
  if (moved.climbTop !== null) {
    y = Math.min(y + BALL.climbSpeed * dt, moved.climbTop);
    verticalVelocity = 0;
    // Clinging, not falling: the tick the wall gives way to a ledge low enough to hop, the
    // hop has to carry on from here. Left airborne, gravity would drop the ball a tick and
    // the landing would snap it the whole mantle height onto the roof in one.
    grounded = true;
    climbing = true;
  } else if (grounded) {
    const ledge = groundY - y;
    if (ledge > 0) {
      // Held at the foot of anything higher than a kerb while it goes up: rolling on into
      // the mantle as it rose would sink the ball into the parapet it is hopping.
      if (ledge > BALL.hopHeight) {
        x = body.x;
        z = body.z;
        hopping = true;
      }
      y = Math.min(groundY, y + BALL.hopSpeed * dt);
    } else if (ledge < -BALL.stepDown) {
      grounded = false;
    } else {
      y = groundY;
    }
  }
  if (!grounded) {
    verticalVelocity -= CHARACTER.gravity * dt;
    y += verticalVelocity * dt;
    if (y <= groundY) {
      y = groundY;
      verticalVelocity = 0;
      grounded = true;
    }
  }
  if (y > body.y) {
    const allowed = world.ceiling(x, z, body.y, y);
    if (allowed < y) {
      y = allowed;
      verticalVelocity = Math.min(0, verticalVelocity);
    }
  }
  return {
    x,
    y,
    z,
    verticalVelocity,
    grounded,
    climbing,
    risen: climbing || hopping ? Math.max(0, y - body.y) : 0,
  };
}

/**
 * How far the ball has rolled this tick, signed, along the way it faces: the ball model
 * spins about its own sideways axis, so motion across it would spin it the wrong way and is
 * left out. Going up a wall or a ledge rolls it forwards as well.
 */
export function rollAdvance(dx: number, dz: number, heading: number, risen: number): number {
  return dx * Math.sin(heading) + dz * Math.cos(heading) + risen;
}

/** The ball's spin about its sideways axis after rolling `distance`, without slipping. */
export function ballRollAngle(distance: number, radius: number = BALL.radius): number {
  return distance / radius;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * How far grown the ball is, 0 to 1, `secondsSinceChange` after the body curled up
 * (`balled`) or stood back up. The pill or blob is drawn at one minus this. A pure function
 * of the time since the change, so a dropped frame or a rebuild shows the same moment.
 */
export function ballMorphScale(balled: boolean, secondsSinceChange: number, seconds: number = BALL.morphSeconds): number {
  const progress = smoothstep(Math.min(1, Math.max(0, secondsSinceChange / seconds)));
  return balled ? progress : 1 - progress;
}

/**
 * The time to record for a change made at `now` when the previous one was made at
 * `previousChangeAt`. A change before the last morph finished starts the new one from where
 * that one had got to, rather than snapping the body back to full size first: smoothstep is
 * symmetric, so being `p` through one morph is being `1 - p` through its reverse.
 */
export function ballChangeTime(now: number, previousChangeAt: number, seconds: number = BALL.morphSeconds): number {
  const progress = Math.min(1, Math.max(0, (now - previousChangeAt) / seconds));
  return now - (1 - progress) * seconds;
}
