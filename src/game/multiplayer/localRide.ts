/**
 * The page's own vehicle as the room sees it: which model it is, how it is tilted and where
 * it stands. Pure reads of a GtaVehicle, so the runtime's frame code only has to call them.
 */
import * as THREE from 'three';
import type { GtaVehicle } from '@/game/vehicles/gtaVehicles';
import { TRAFFIC_MODELS } from '@/game/vehicles/trafficVehicles';
import { seatCapacity, type SeatPoint } from './vehicleSeats';

const EULER = new THREE.Euler(0, 0, 0, 'YXZ');

/** Which ambient model a 'traffic' vehicle is: its index in TRAFFIC_MODELS, which every page
 * shares; null for any other kind. */
export function trafficVariant(vehicle: Pick<GtaVehicle, 'kind' | 'modelFile'>): number | null {
  if (vehicle.kind !== 'traffic' || !vehicle.modelFile) return null;
  const index = TRAFFIC_MODELS.findIndex((model) => model.file === vehicle.modelFile);
  return index >= 0 ? index : null;
}

/** Heading, pitch and roll of a body, in the order the avatars apply them (YXZ). */
export function bodyTilt(quaternion: THREE.Quaternion): { yaw: number; pitch: number; roll: number } {
  EULER.setFromQuaternion(quaternion, 'YXZ');
  return { yaw: EULER.y, pitch: EULER.x, roll: EULER.z };
}

/** Where the driver sits in the vehicle's frame, the seat the others are laid out from. */
export function driverSeat(vehicle: GtaVehicle): SeatPoint | null {
  const seat = vehicle.metadata.seats.find((entry) => entry.driver) ?? vehicle.metadata.seats[0];
  return seat ? { x: seat.position.x, y: seat.position.y, z: seat.position.z } : null;
}

/** How many ride in this vehicle, by its kind and, for an ambient car, its length. */
export function vehicleCapacity(vehicle: Pick<GtaVehicle, 'kind' | 'modelFile'>): number {
  const variant = trafficVariant(vehicle);
  return seatCapacity(vehicle.kind, variant === null ? undefined : TRAFFIC_MODELS[variant].length);
}
