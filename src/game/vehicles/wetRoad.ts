/** How much of its grip a tyre loses on a soaked road: enough that a corner taken flat out in
 * the dry slides, and a stop is planned for. Between arcade and real, which is nearer half. */
export const WET_GRIP_LOSS = 0.38;

/** What the road leaves of a tyre's grip, `wet` 0 dry .. 1 soaked. */
export function wetRoadGrip(wet: number): number {
  return 1 - WET_GRIP_LOSS * Math.min(1, Math.max(0, wet));
}
