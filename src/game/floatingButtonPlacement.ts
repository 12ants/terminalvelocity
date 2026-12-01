/**
 * Where a floating button (ENTER over the car, MOUNT over the horse, GET OFF on the bus
 * door, TALK beside the driver) stands on screen for the point in the world it belongs to.
 *
 * A press a floating button offers is not drawn a second time at the foot of the screen
 * (hintPrompt.ts), so a button hidden because its object had left the view was the press
 * gone altogether: the car parked just behind the camera, in reach and enterable with E,
 * had no prompt anywhere. So it is never hidden for being off screen. It is held at the
 * edge on the side its object is, where turning the view that way brings the object in,
 * and says which edge so the HUD can point its arrow that way.
 *
 * Pure, so behind the camera, the corners and the hand-over between on and off screen are
 * unit tested without a canvas.
 */

export type ScreenEdge = 'left' | 'right' | 'top' | 'bottom';

export interface FloatingButtonPlacement {
  /** The button's foot, its bottom centre, in CSS pixels from the canvas's top left. */
  x: number;
  y: number;
  /** The screen edge the object is off, or null while the object is on screen. */
  edge: ScreenEdge | null;
}

/** Clip w at or under this is on or behind the camera's plane, where dividing by it would
 * mirror the point through the middle of the screen or blow it up to infinity. */
const BEHIND_W = 1e-6;

/**
 * `clipX`, `clipY` and `clipW` are the anchor in clip space before the perspective divide
 * (Vector4.applyMatrix4 through the view and projection matrices); `w` is positive in front
 * of the camera. `button` is its measured size, and `margin` how far in from the canvas's
 * edge it is kept.
 */
export function placeFloatingButton(
  clipX: number,
  clipY: number,
  clipW: number,
  viewport: Readonly<{ width: number; height: number }>,
  button: Readonly<{ width: number; height: number }>,
  margin: number,
): FloatingButtonPlacement {
  const { width, height } = viewport;
  const centreX = width / 2;
  const centreY = height / 2;
  let x: number;
  let y: number;
  let edge: ScreenEdge | null = null;
  const inFront = clipW > BEHIND_W;
  if (inFront) {
    x = (clipX / clipW + 1) / 2 * width;
    y = (1 - clipY / clipW) / 2 * height;
  } else {
    // Behind, the undivided clip x and y still point the way the object is from the line
    // of sight; divided by a negative w they would point the opposite way.
    x = centreX + clipX * centreX;
    y = centreY - clipY * centreY;
  }
  if (!inFront || x < 0 || x > width || y < 0 || y > height) {
    // Off screen: walked in from the anchor along the line to the middle of the screen,
    // to where that line crosses the screen's edge. Cut there rather than against the box
    // the clamp below keeps the button in, so an object leaving the view slides the button
    // along the edge from exactly where it was, with no jump towards the middle.
    let dx = x - centreX;
    let dy = y - centreY;
    if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) {
      // Straight behind, on the line of sight: below, where the ground behind the player is.
      dx = 0;
      dy = 1;
    }
    const toSide = dx === 0 ? Infinity : centreX / Math.abs(dx);
    const toTopOrBottom = dy === 0 ? Infinity : centreY / Math.abs(dy);
    const t = Math.min(toSide, toTopOrBottom);
    x = centreX + dx * t;
    y = centreY + dy * t;
    edge = toSide <= toTopOrBottom ? (dx < 0 ? 'left' : 'right') : (dy < 0 ? 'top' : 'bottom');
  }
  // Kept whole on screen: the foot is the anchor, so the button stands up from it.
  const halfWidth = button.width / 2 + margin;
  const top = button.height + margin;
  return {
    x: clamp(x, halfWidth, Math.max(halfWidth, width - halfWidth)),
    y: clamp(y, top, Math.max(top, height - margin)),
    edge,
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
