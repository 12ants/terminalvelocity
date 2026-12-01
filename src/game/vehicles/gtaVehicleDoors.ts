import * as THREE from 'three';
import type { GtaDoor } from './gtaVehicleModel';

export interface DoorState { door: GtaDoor; opening: number; velocity: number }
export function createDoorState(door: GtaDoor): DoorState { return { door, opening: 0, velocity: 0 }; }

/** Open doors respond to acceleration; a closed latch wins over every inertial force. */
export function stepDoor(state: DoorState, target: number, dt: number, acceleration: number): void {
  let left = Math.max(0, dt);
  while (left > 1e-8) {
    const step = Math.min(left, 1 / 120);
    left -= step;
    state.velocity += ((target - state.opening) * 90 - state.velocity * 16
      + (target > 0 ? THREE.MathUtils.clamp(acceleration, -30, 30) * state.door.side * 0.08 : 0)) * step;
    state.opening += state.velocity * step;
    if (state.opening < 0 || state.opening > 1) { state.opening = THREE.MathUtils.clamp(state.opening, 0, 1); state.velocity *= -0.2; }
    if (target === 0 && state.opening < 0.001 && Math.abs(state.velocity) < 0.02) { state.opening = 0; state.velocity = 0; }
  }
  state.door.node.quaternion.copy(state.door.closedRotation)
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), state.door.side * state.opening));
}
