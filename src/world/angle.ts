/**
 * `radians` folded into (-pi, pi]: the signed turn between two headings, whichever way
 * round is shorter. Through atan2 rather than a modulo, so a heading many turns away (a
 * yaw accumulated over a long drive) folds without drifting by a float's worth per turn.
 */
export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}
