import * as THREE from 'three';
import type { GtaVehicleKind } from './gtaVehicleCatalog';
import type { GtaEntrance, GtaSeat } from './gtaVehicleModel';
import type { BoxmanClip } from '@/game/player/boxmanAnimation';
import { MOVEMENT } from '@/game/gameplayConfig';

export interface VehiclePose { position: THREE.Vector3; quaternion: THREE.Quaternion }
type VehiclePhase = 'aligning' | 'opening' | 'entering' | 'closingInside' | 'driving' | 'exiting' | 'closingOutside' | 'finished';
export interface VehicleInteraction {
  kind: GtaVehicleKind;
  seat: GtaSeat;
  entrance: GtaEntrance;
  phase: VehiclePhase;
  clip: BoxmanClip;
  elapsed: number;
  duration: (clip: BoxmanClip) => number;
  localPosition: THREE.Vector3;
  localRotation: THREE.Quaternion;
  startPosition: THREE.Vector3;
  startRotation: THREE.Quaternion;
  exitPosition: THREE.Vector3;
  closeOutside: boolean;
  doorTarget: number;
  side: 'left' | 'right';
}

export function occupantWorldPose(vehicle: VehiclePose, position: THREE.Vector3, rotation: THREE.Quaternion): VehiclePose {
  return { position: position.clone().applyQuaternion(vehicle.quaternion).add(vehicle.position), quaternion: vehicle.quaternion.clone().multiply(rotation) };
}

/** How near a driver's entrance, in 3D metres, ENTER comes up and E gets in. A stride or
 * two out from the door rather than at it: at 2.4 the player had to find the door's own
 * patch of ground beside a long vehicle before it would offer itself. */
export const DRIVER_ENTRANCE_REACH = 3.5;
/** The fastest the walker is carried to the entrance before the door clip, m/s: a run.
 * Below that the move takes its 0.18s; from the far edge of DRIVER_ENTRANCE_REACH it
 * would otherwise be a three-metre jump in a few frames. */
const ALIGN_PACE = MOVEMENT.personRunSpeed;
const ALIGN_MIN_SECONDS = 0.18;

export function nearestDriverEntrance(seats: readonly GtaSeat[], vehicle: VehiclePose, player: THREE.Vector3, reach = DRIVER_ENTRANCE_REACH): { seat: GtaSeat; entrance: GtaEntrance; distance: number } | null {
  let best: ReturnType<typeof nearestDriverEntrance> = null;
  for (const seat of seats) {
    if (!seat.driver) continue;
    for (const entrance of seat.entrances) {
      const world = occupantWorldPose(vehicle, entrance.position, entrance.quaternion);
      const distance = world.position.distanceTo(player);
      if (distance <= reach && (!best || distance < best.distance)) best = { seat, entrance, distance };
    }
  }
  return best;
}

export function vehiclePointVelocity(body: VehiclePose & { linearVelocity: THREE.Vector3; angularVelocity: THREE.Vector3 }, point: THREE.Vector3): THREE.Vector3 {
  return body.angularVelocity.clone().cross(point.clone().sub(body.position)).add(body.linearVelocity);
}

/** How far into the seat the body is, 0 standing to 1 sat: what its legs fold up by, for a
 * vehicle with its floor close under the seat (GtaSeat.footwell). */
export function seatedShare(state: Pick<VehicleInteraction, 'phase' | 'elapsed' | 'duration' | 'clip'>): number {
  switch (state.phase) {
    case 'closingInside': case 'driving': return 1;
    case 'entering': return Math.min(1, state.elapsed / state.duration(state.clip));
    case 'exiting': return Math.max(0, 1 - state.elapsed / state.duration(state.clip));
    default: return 0;
  }
}

function clipFor(state: VehicleInteraction, phase: VehiclePhase): BoxmanClip {
  switch (phase) {
    case 'opening': return `open_door_standing_${state.side}`;
    case 'entering': return state.kind === 'airplane' ? `enter_airplane_${state.side}` : `sit_down_${state.side}`;
    case 'closingInside': return `close_door_sitting_${state.side}`;
    case 'exiting': return state.kind === 'airplane' ? 'jump_idle' : `stand_up_${state.side}`;
    case 'closingOutside': return `close_door_standing_${state.side}`;
    case 'driving': return 'driving';
    default: return 'idle';
  }
}

function enterPhase(state: VehicleInteraction, phase: VehiclePhase): void {
  state.phase = phase;
  state.elapsed = 0;
  state.startPosition.copy(state.localPosition);
  state.startRotation.copy(state.localRotation);
  state.clip = clipFor(state, phase);
}

export function createVehicleInteraction(kind: GtaVehicleKind, seat: GtaSeat, entrance: GtaEntrance, start: THREE.Vector3, rotation: THREE.Quaternion, duration: VehicleInteraction['duration']): VehicleInteraction | null {
  const state: VehicleInteraction = {
    kind, seat, entrance, phase: 'aligning', clip: 'idle', elapsed: 0, duration,
    localPosition: start.clone(), localRotation: rotation.clone(), startPosition: start.clone(), startRotation: rotation.clone(),
    exitPosition: entrance.position.clone(), closeOutside: true, doorTarget: 0,
    side: entrance.position.x >= seat.position.x ? 'left' : 'right',
  };
  const required: VehiclePhase[] = ['entering', 'exiting', 'driving', ...(seat.door ? ['opening', 'closingInside', 'closingOutside'] as const : [])];
  if (required.some((phase) => !(duration(clipFor(state, phase)) > 0))) return null;
  return state;
}

export function requestVehicleExit(state: VehicleInteraction, localExit: THREE.Vector3, closeOutside: boolean): boolean {
  if (state.phase !== 'driving') return false;
  state.exitPosition.copy(localExit);
  state.closeOutside = closeOutside && state.seat.door !== null;
  state.doorTarget = 1;
  enterPhase(state, 'exiting');
  return true;
}

export function stepVehicleInteraction(state: VehicleInteraction, dt: number): void {
  let remaining = Math.max(0, dt);
  // A bounded number of phases lets a delayed frame consume its time without skipping
  // the final pose or replaying a door event on the following frame.
  for (let transitions = 0; transitions < 8; transitions++) {
    if (state.phase === 'driving' || state.phase === 'finished') return;
    const length = state.phase === 'aligning'
      ? Math.max(ALIGN_MIN_SECONDS, state.startPosition.distanceTo(state.entrance.position) / ALIGN_PACE)
      : state.duration(state.clip);
    const consumed = Math.min(remaining, Math.max(0, length - state.elapsed));
    state.elapsed += consumed;
    remaining -= consumed;
    const t = Math.min(1, state.elapsed / length);
    const eased = (1 - Math.cos(Math.PI * t)) / 2;
    const target = state.phase === 'aligning' ? state.entrance.position
      : state.phase === 'entering' ? state.seat.position
        : state.phase === 'exiting' ? state.exitPosition : state.startPosition;
    const rotation = state.phase === 'aligning' || state.phase === 'exiting' ? state.entrance.quaternion : state.seat.quaternion;
    state.localPosition.lerpVectors(state.startPosition, target, eased);
    state.localRotation.slerpQuaternions(state.startRotation, rotation, eased);
    if (state.phase === 'opening' && state.elapsed >= Math.min(0.3, length * 0.5)) state.doorTarget = 1;
    if ((state.phase === 'closingInside' || state.phase === 'closingOutside') && state.elapsed >= Math.min(0.4, length * 0.5)) state.doorTarget = 0;
    if (state.elapsed < length - 1e-8) return;
    switch (state.phase) {
      case 'aligning': enterPhase(state, state.seat.door ? 'opening' : 'entering'); break;
      case 'opening': enterPhase(state, 'entering'); break;
      case 'entering': enterPhase(state, state.seat.door ? 'closingInside' : 'driving'); break;
      case 'closingInside': enterPhase(state, 'driving'); break;
      case 'exiting': enterPhase(state, state.closeOutside ? 'closingOutside' : 'finished'); break;
      case 'closingOutside': enterPhase(state, 'finished'); break;
    }
    if (remaining <= 0) return;
  }
}

/** Candidates stay on the selected entrance side; never route a walker through a cabin. */
export function chooseVehicleExit(state: VehicleInteraction, vehicle: VehiclePose, clear: (worldPoint: THREE.Vector3) => boolean): THREE.Vector3 | null {
  const sign = state.side === 'left' ? 1 : -1;
  for (const outward of [0.35, 0.8, 1.4, 2]) {
    const candidate = state.entrance.position.clone();
    candidate.x += sign * outward;
    if (state.kind === 'airplane') candidate.y = state.seat.position.y + 1;
    if (clear(occupantWorldPose(vehicle, candidate, state.entrance.quaternion).position)) return candidate;
  }
  return null;
}

/** Clearance excludes the body being removed, but must still reject surrounding walls. */
export function chooseVehicleRemovalExit(state: VehicleInteraction, vehicle: VehiclePose, clear: (worldPoint: THREE.Vector3) => boolean): THREE.Vector3 | null {
  return chooseVehicleExit(state, vehicle, clear)
    ?? (clear(occupantWorldPose(vehicle, state.seat.position, state.seat.quaternion).position) ? state.seat.position.clone() : null);
}
