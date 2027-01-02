/**
 * Who sits where in a vehicle someone else is driving.
 *
 * The seats are worked out the same way on every page, from the vehicle and nothing else,
 * so there is no seat message to send, lose or argue over: a passenger says which seat it
 * took (PeerState.s) and everyone lays the same seats out.
 */
import type { Footwell } from '@/game/vehicles/gtaVehicleModel';
import { MAX_SEATS } from './protocol';

export interface SeatPoint {
  x: number; y: number; z: number;
  footwell?: Footwell;
}

/** The SL bus is the longest thing with a model: eight seats in a car-sized layout is
 * already a crowd, and a bus carries a good deal more than anyone needs in a road trip. */
const BUS_LENGTH = 9;
/** Rows of the layout this far apart along the vehicle, metres: a saloon's back seat. */
const ROW_GAP = 0.95;
/** A driver this close to the centreline (a helicopter's, an aeroplane's) has its partner
 * beside it rather than mirrored through it. */
const CENTRE_BAND = 0.3;
const SIDE_GAP = 0.9;

/** How many people a vehicle carries, driver included. Sized to the vehicle: the road
 * trip's four in a car, a motorhome's table, a helicopter's bench, a bus's rows, two in
 * the aeroplane's cockpit. `length` is the model's length in metres, which only the
 * ambient cars (kind 'traffic') and the boats vary in. */
export function seatCapacity(kind: string | null, length = 4.2): number {
  switch (kind) {
    case 'rv': return 6;
    case 'helicopter': return 4;
    case 'airplane': return 2;
    case 'traffic':
      if (length >= BUS_LENGTH) return 10;
      if (length >= 5) return 6;
      return 4;
    case 'boat':
      if (length >= 7) return length >= 20 ? 10 : 6;
      return length >= 5 ? 4 : 3;
    default: return 1;
  }
}

/** Where seat `index` is, in the vehicle's frame, given the driver's seat. Seat 0 is the
 * driver's own; 1 is beside it, and the rest are rows behind, a pair to a row. */
export function seatPosition(driver: SeatPoint, index: number): SeatPoint {
  const row = Math.floor(index / 2);
  const partner = index % 2 === 1;
  const z = driver.z - row * ROW_GAP;
  if (!partner) return { x: driver.x, y: driver.y, z, footwell: driver.footwell };
  const x = Math.abs(driver.x) < CENTRE_BAND ? driver.x + SIDE_GAP : -driver.x;
  return { x, y: driver.y, z, footwell: driver.footwell };
}

export interface SeatClaimOf {
  /** The passenger. */
  id: string;
  owner: string;
  seat: number;
}

/**
 * The claims that stand, a seat to one passenger. Two players can take the same seat in
 * the same tenth of a second, each seeing it free; the one with the lower id keeps it, on
 * every page alike, and the other finds out because its claim is not in the result and
 * moves to the next free seat. A seat the vehicle does not have, or the driver's own, never
 * stands.
 */
export function standingClaims(
  claims: readonly SeatClaimOf[],
  capacityOf: (owner: string) => number,
): Map<string, SeatClaimOf> {
  const seatTaken = new Map<string, SeatClaimOf>();
  for (const claim of [...claims].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (claim.seat < 1 || claim.seat >= Math.min(MAX_SEATS, capacityOf(claim.owner))) continue;
    const key = `${claim.owner}#${claim.seat}`;
    if (!seatTaken.has(key)) seatTaken.set(key, claim);
  }
  return new Map([...seatTaken.values()].map((claim) => [claim.id, claim]));
}

/** The lowest passenger seat nobody holds, or null when the vehicle is full. */
export function freeSeat(
  owner: string,
  capacity: number,
  standing: ReadonlyMap<string, SeatClaimOf>,
): number | null {
  const taken = new Set<number>();
  for (const claim of standing.values()) if (claim.owner === owner) taken.add(claim.seat);
  for (let seat = 1; seat < Math.min(MAX_SEATS, capacity); seat++) {
    if (!taken.has(seat)) return seat;
  }
  return null;
}

/** What a passenger's own page should do with its seat this frame. The board is built by a
 * layer that runs after the frame that sat the passenger down, so a board that does not
 * list the claim yet is no reason to get out: only a ride that is gone, or someone else
 * standing on the seat, is. */
export function seatStatus(
  self: string,
  claim: { o: string; i: number },
  rideDriven: boolean,
  standing: ReadonlyMap<string, SeatClaimOf>,
): 'sit' | 'pending' | 'lost' | 'gone' {
  if (!rideDriven) return 'gone';
  const held = standing.get(self);
  if (held && held.owner === claim.o && held.seat === claim.i) return 'sit';
  for (const other of standing.values()) {
    if (other.id !== self && other.owner === claim.o && other.seat === claim.i) return 'lost';
  }
  return 'pending';
}
