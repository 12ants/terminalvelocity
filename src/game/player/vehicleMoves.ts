/** The sine ease (Sketchbook's easeInOutSine) a body is moved into and out of a seat or a saddle by. */
export function easeVehicleMove(progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  return (1 - Math.cos(Math.PI * t)) / 2;
}
