/** How far the knob travels, as a share of the ring's width: the ring is sized in CSS and is
 * smaller on a narrow or a low screen, and the thumb's reach has to shrink with it. */
const TRAVEL = 0.4;
/** The travel of a ring with no size (not laid out): the full-sized one's. */
const UNSIZED_TRAVEL = 64;
/** Taken from each axis on its own, not from the distance. With a round dead zone a thumb
 * held hard left and a hair low was also a touch of reverse, which a moving car answers
 * with its full brakes, and one pushed straight up always steered a little. */
const AXIS_DEADZONE = 0.15;
/** Steering grows slower than the thumb moves and still reaches full lock at the rim. Only
 * steering: on the throttle the curve would cost a diagonal push half its speed. */
const TURN_CURVE = 1.6;

export interface StickReading {
  /** Where the knob is drawn, in pixels from the centre. */
  x: number;
  y: number;
  /** -1..1, up the screen is ahead. */
  forward: number;
  /** -1..1, left is positive, as A is. */
  turn: number;
}

/** The stick for a thumb `dx`, `dy` pixels from the centre of a ring `width` pixels wide. */
export function readStick(dx: number, dy: number, width: number): StickReading {
  const travel = width > 0 ? width * TRAVEL : UNSIZED_TRAVEL;
  const pull = Math.min(1, travel / Math.max(Math.hypot(dx, dy), 1e-6));
  const x = dx * pull;
  const y = dy * pull;
  return { x, y, forward: axis(-y / travel, 1), turn: axis(-x / travel, TURN_CURVE) };
}

/** Ramped from the dead zone's edge, so leaving it starts at nothing rather than with a jolt. */
function axis(value: number, curve: number): number {
  const past = (Math.abs(value) - AXIS_DEADZONE) / (1 - AXIS_DEADZONE);
  return past <= 0 ? 0 : Math.sign(value) * Math.min(1, past) ** curve;
}
