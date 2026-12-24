/** How far a finger may slide, in pixels, and still have tapped. */
const TAP_SLACK = 10;

export function isTap(from: { x: number; y: number }, to: { clientX: number; clientY: number }): boolean {
  return Math.hypot(to.clientX - from.x, to.clientY - from.y) <= TAP_SLACK;
}
