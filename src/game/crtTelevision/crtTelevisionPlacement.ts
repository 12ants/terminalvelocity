/**
 * Where the CRT TV stands beside a sedan, as a pure function of the sedan's pose.
 *
 * Headings follow the runtime's `basis`: forward is (sin h, cos h), right is (-cos h, sin h).
 * The sedan's driver's door is on its left, so the TV goes on the right, where the walk to
 * the door never crosses it. Its screen faces back along the car, toward where the chase
 * camera and a player who has just spawned the car stand, turned partly in toward the car
 * so the two read as one picture.
 */

export interface CrtSpot { x: number; z: number; yaw: number }

/** Out from the sedan's centre: past its half-width and the TV's own, with room to spare
 * so the car does not start touching it. */
const SIDE_OFFSET = 2.3;
/** The passenger-side spot sits a little ahead of centre, beside the front wheel, so the
 * chase camera behind the car sees past the car's flank to the screen. */
const FORWARD_OFFSET = 0.5;
/** The fallback goes behind the driver's door, which is at about the car's centre. */
const FALLBACK_BACK = 1.8;
/** How far in toward the car the screen is turned from facing straight back, radians. */
export const CRT_TURN = 0.5;

/** Candidate spots, best first: the passenger side, then behind the driver's door. */
export function crtTelevisionSpots(x: number, z: number, heading: number): CrtSpot[] {
  const forwardX = Math.sin(heading);
  const forwardZ = Math.cos(heading);
  const rightX = -Math.cos(heading);
  const rightZ = Math.sin(heading);
  return [
    {
      x: x + rightX * SIDE_OFFSET + forwardX * FORWARD_OFFSET,
      z: z + rightZ * SIDE_OFFSET + forwardZ * FORWARD_OFFSET,
      yaw: heading + Math.PI - CRT_TURN,
    },
    {
      x: x - rightX * SIDE_OFFSET - forwardX * FALLBACK_BACK,
      z: z - rightZ * SIDE_OFFSET - forwardZ * FALLBACK_BACK,
      yaw: heading + Math.PI + CRT_TURN,
    },
  ];
}

/** The first spot nothing is in the way of. With none clear the first is still the best
 * guess: the sedan was parked there without a check either. */
export function pickCrtSpot(spots: CrtSpot[], isClear: (spot: CrtSpot) => boolean): CrtSpot {
  return spots.find(isClear) ?? spots[0];
}
