/**
 * `radians` folded into (-pi, pi]: the signed turn between two headings, whichever way
 * round is shorter. Through atan2 rather than a modulo, so a heading many turns away (a
 * yaw accumulated over a long drive) folds without drifting by a float's worth per turn.
 */
export function wrapAngle(radians: number): number {
  return Math.atan2(Math.sin(radians), Math.cos(radians));
}

/** Angle between two undirected axes, folded into 0..pi/2: a street and the same street
 * reversed are one axis, not two. */
export function axisSeparation(a: number, b: number): number {
  const delta = Math.abs(a - b) % Math.PI;
  return Math.min(delta, Math.PI - delta);
}
