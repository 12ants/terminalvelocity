/**
 * The look drag (mouse or the touch look pad) and the walker's steering.
 *
 * The chase camera always settles straight behind whatever the player is, looking the way
 * it faces. A drag swings the view off that heading for a look round and eases back once
 * it stops; on foot, walking forward while looking aside brings the walker round to face
 * the view instead, so a drag is also how the mouse steers. A/D turn the walker the way
 * they turn a car, so the camera behind it never ends up looking at its face.
 *
 * Everything here is pure arithmetic on a small state object, so the frame loop only has
 * to feed it deltas and read headings back.
 *
 * Convention, as in cameraRig: forward is `(sin h, 0, cos h)` and `+x` is left of forward,
 * so a larger heading is a turn to the left.
 */

export const LOOK = {
  /** Radians of yaw per pixel dragged. gta11's mouse turns about this fast at its default
   * sensitivity. */
  yawPerPixel: 0.0045,
  /** Degrees of camera pitch per pixel dragged. */
  pitchDegPerPixel: 0.18,
  /** The pitch dial (cameraSettings) plus this offset is what the boom is aimed at; the
   * boom itself clamps the elevation, so these only stop the offset winding up. */
  minPitchDeg: -35,
  maxPitchDeg: 45,
  /** Seconds without a drag before the view swings back behind the body. */
  recentreDelay: 1.4,
  recentreTau: 0.6,
  /** The same with a weapon up on horseback, where the look is the aim: long enough to
   * ride past something still shooting at it. */
  aimRecentreDelay: 4,
  /** rad/s the walker turns toward a view dragged aside while walking forward. */
  steerToLookRate: 4,
  /** Fraction of walking pace a walker backs off at (S). */
  backpedal: 0.55,
} as const;

export interface LookState {
  /** Offset of the view from the followed body's heading. */
  yaw: number;
  /** Degrees added to the camera pitch dial. */
  pitchDeg: number;
  /** Seconds since the last drag. */
  idle: number;
}

export function createLookState(yaw = 0): LookState {
  return { yaw, pitchDeg: 0, idle: Number.POSITIVE_INFINITY };
}

/** A drag of `dx`, `dy` pixels. Right turns the view right, up looks up. */
export function applyLookDelta(state: LookState, dx: number, dy: number): void {
  if (dx === 0 && dy === 0) return;
  state.yaw = wrap(state.yaw - dx * LOOK.yawPerPixel);
  state.pitchDeg = Math.min(LOOK.maxPitchDeg, Math.max(LOOK.minPitchDeg, state.pitchDeg + dy * LOOK.pitchDegPerPixel));
  state.idle = 0;
}

/** Eases the look offset back to straight behind the body once the drag has stopped for
 * `delay` seconds. */
export function recentreLook(state: LookState, dt: number, delay: number = LOOK.recentreDelay): void {
  state.idle += dt;
  if (state.idle < delay) return;
  const keep = Math.exp(-dt / LOOK.recentreTau);
  state.yaw *= keep;
  state.pitchDeg *= keep;
}

interface WalkerSteer {
  /** The walker's new facing. */
  heading: number;
  /** Which way the step goes: the facing, or straight back from it. */
  moveHeading: number;
  /** 0..1 of walking pace. */
  magnitude: number;
}

/**
 * One tick of on-foot steering: `turn` (A/D, +1 left) turns the walker at `turnRate`,
 * `forward` (W/S) walks it along its facing or backs it off. While walking forward with
 * the view dragged aside, the walker turns toward the view and the offset shrinks by the
 * same amount, so the camera holds still while the body comes round under it.
 */
export function steerWalker(
  heading: number,
  look: LookState,
  forward: number,
  turn: number,
  turnRate: number,
  dt: number,
): WalkerSteer {
  let next = heading + turn * turnRate * dt;
  if (forward > 0 && look.yaw !== 0) {
    const reach = LOOK.steerToLookRate * dt;
    const step = Math.max(-reach, Math.min(reach, look.yaw));
    next += step;
    look.yaw -= step;
  }
  next = wrap(next);
  return {
    heading: next,
    moveHeading: forward < 0 ? wrap(next + Math.PI) : next,
    magnitude: Math.min(1, Math.abs(forward)) * (forward < 0 ? LOOK.backpedal : 1),
  };
}

function wrap(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}
