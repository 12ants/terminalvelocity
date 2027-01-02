import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createVehicleInteraction, DRIVER_ENTRANCE_REACH, seatedShare, stepVehicleInteraction, type VehicleInteraction, requestVehicleExit, nearestDriverEntrance, vehiclePointVelocity, occupantWorldPose } from '@/game/vehicles/gtaVehicleInteraction';
import { MOVEMENT } from '@/game/gameplayConfig';
import { readGtaVehicleMetadata } from '@/game/vehicles/gtaVehicleModel';
import { createDoorState, stepDoor } from '@/game/vehicles/gtaVehicleDoors';

function fixture(door = true) {
  const scene = new THREE.Group();
  const seat = new THREE.Object3D(); seat.name = 'driver'; seat.position.set(0.3, 0.3, 0);
  seat.userData = { data: 'seat', seat_type: 'driver', entry_points: 'entrance', ...(door ? { door_object: 'door' } : {}) };
  const entrance = new THREE.Object3D(); entrance.name = 'entrance'; entrance.position.set(1.5, 0, 0);
  const hinge = new THREE.Object3D(); hinge.name = 'door'; hinge.rotation.z = 0.2;
  scene.add(seat, entrance, hinge);
  return readGtaVehicleMetadata(scene, 1).seats[0];
}
const pose = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
const duration = () => 0.5;

describe('vehicle interaction', () => {
  it('requires a driver entrance within 3D reach, including vehicle tilt', () => {
    const seat = fixture();
    expect(nearestDriverEntrance([seat], pose, new THREE.Vector3(1.5, 0, 0))).not.toBeNull();
    expect(nearestDriverEntrance([seat], { ...pose, position: new THREE.Vector3(0, 10, 0) }, new THREE.Vector3(1.5, 0, 0))).toBeNull();
    seat.driver = false;
    expect(nearestDriverEntrance([seat], pose, new THREE.Vector3())).toBeNull();
  });
  it('offers the door from the edge of its reach, and carries the walker there at no more than a run', () => {
    const seat = fixture();
    const entrance = seat.entrances[0].position;
    const far = entrance.clone().add(new THREE.Vector3(DRIVER_ENTRANCE_REACH - 0.05, 0, 0));
    expect(nearestDriverEntrance([seat], pose, far)).not.toBeNull();
    expect(nearestDriverEntrance([seat], pose, entrance.clone().add(new THREE.Vector3(DRIVER_ENTRANCE_REACH + 0.05, 0, 0)))).toBeNull();
    const state = createVehicleInteraction('traffic', seat, seat.entrances[0], far, new THREE.Quaternion(), duration)!;
    let seconds = 0;
    let previous = state.localPosition.clone();
    while (state.phase === 'aligning' && seconds < 2) {
      stepVehicleInteraction(state, 1 / 60);
      seconds += 1 / 60;
      // Eased, so the middle is the fastest: still never more than twice a run on average.
      expect(state.localPosition.distanceTo(previous) * 60).toBeLessThan(MOVEMENT.personRunSpeed * 2);
      previous = state.localPosition.clone();
    }
    expect(seconds).toBeGreaterThan(0.3);
    expect(state.phase).toBe('opening');
  });
  it('plays door and seating phases to their clip durations before enabling driving', () => {
    const seat = fixture();
    const state = createVehicleInteraction('traffic', seat, seat.entrances[0], seat.entrances[0].position, new THREE.Quaternion(), duration)!;
    const phases = new Set([state.phase]);
    for (let i = 0; i < 150; i++) { stepVehicleInteraction(state, 1 / 60); phases.add(state.phase); }
    expect([...phases]).toEqual(['aligning', 'opening', 'entering', 'closingInside', 'driving']);
    expect(state.localPosition.distanceTo(state.seat.position)).toBeLessThan(0.001);
    expect(requestVehicleExit(state, new THREE.Vector3(2, 0, 0), true)).toBe(true);
    expect(requestVehicleExit(state, new THREE.Vector3(2, 0, 0), true)).toBe(false);
    for (let i = 0; i < 150; i++) stepVehicleInteraction(state, 1 / 60);
    expect(state.phase).toBe('finished');
  });
  it('handles a doorless airplane and refuses unavailable required animation clips', () => {
    const seat = fixture(false);
    const state = createVehicleInteraction('airplane', seat, seat.entrances[0], seat.entrances[0].position, new THREE.Quaternion(), duration)!;
    stepVehicleInteraction(state, 2);
    expect(state.phase).toBe('driving');
    expect(requestVehicleExit(state, new THREE.Vector3(2, 1, 0), false)).toBe(true);
    expect(state.clip).toBe('jump_idle');
    stepVehicleInteraction(state, 2);
    expect(state.phase).toBe('finished');
    expect(createVehicleInteraction('traffic', fixture(), seat.entrances[0], new THREE.Vector3(), new THREE.Quaternion(), () => 0)).toBeNull();
  });
  it('carries occupant position and orientation through a pitched vehicle pose', () => {
    const vehicle = { position: new THREE.Vector3(2, 3, 4), quaternion: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2) };
    const result = occupantWorldPose(vehicle, new THREE.Vector3(0, 0, 2), new THREE.Quaternion());
    expect(result.position.distanceTo(new THREE.Vector3(2, 1, 4))).toBeLessThan(1e-6);
    expect(result.quaternion.angleTo(vehicle.quaternion)).toBeLessThan(1e-6);
  });
  it('inherits linear and angular velocity at the exit point', () => {
    expect(vehiclePointVelocity({ ...pose, linearVelocity: new THREE.Vector3(0, 2, 10), angularVelocity: new THREE.Vector3(0, 1, 0) }, new THREE.Vector3(2, 0, 0)).toArray()).toEqual([0, 2, 8]);
  });
  it('limits a swinging door and preserves the authored hinge transform', () => {
    const door = fixture().door!;
    const state = createDoorState(door);
    for (let i = 0; i < 120; i++) stepDoor(state, 1, 1 / 60, 30);
    expect(state.opening).toBeGreaterThan(0.9); expect(state.opening).toBeLessThanOrEqual(1);
    for (let i = 0; i < 120; i++) stepDoor(state, 0, 1 / 60, -30);
    expect(state.opening).toBe(0);
    expect(door.node.quaternion.angleTo(door.closedRotation)).toBeLessThan(1e-6);
  });
});

describe('seatedShare', () => {
  it('goes from standing to sat as the body gets in, and back as it gets out', () => {
    const at = (phase: VehicleInteraction['phase'], elapsed: number) => seatedShare({ phase, elapsed, clip: 'idle', duration: () => 2 });
    expect(at('opening', 1)).toBe(0);
    expect(at('entering', 1)).toBe(0.5);
    expect(at('closingInside', 1)).toBe(1);
    expect(at('driving', 0)).toBe(1);
    expect(at('exiting', 1.5)).toBe(0.25);
    expect(at('closingOutside', 0)).toBe(0);
  });
});

describe('safe exits', () => {
  it('chooses a clear alternative and refuses an entirely blocked exit', async () => {
    const { chooseVehicleExit } = await import('@/game/vehicles/gtaVehicleInteraction');
    const seat = fixture();
    const state = createVehicleInteraction('traffic', seat, seat.entrances[0], new THREE.Vector3(), new THREE.Quaternion(), duration)!;
    const exit = chooseVehicleExit(state, pose, (point) => point.x > 2);
    expect(exit?.x).toBeGreaterThan(2);
    expect(chooseVehicleExit(state, pose, () => false)).toBeNull();
  });
});

describe('exit clearance', () => {
  it('rejects dynamic hulls and walls but permits ground below the feet', async () => {
    const { isVehicleExitClear } = await import('@/game/vehicles/gtaVehicleExit');
    const { createBody } = await import('@/physics/rigidBody');
    const { box, collider } = await import('@/physics/types');
    const wall = createBody({ id: 'wall', type: 'static', position: new THREE.Vector3(0, 1, 0), colliders: [collider(box(0.2, 1, 2))] });
    expect(isVehicleExitClear([wall], new THREE.Vector3())).toBe(false);
    expect(isVehicleExitClear([wall], new THREE.Vector3(2, 0, 0))).toBe(true);
    const ground = createBody({ id: 'ground', type: 'static', position: new THREE.Vector3(0, -1, 0), colliders: [collider(box(10, 1, 10))] });
    expect(isVehicleExitClear([ground], new THREE.Vector3())).toBe(true);
  });
});


describe('vehicle removal exit', () => {
  it('uses the vacated seat only when clear and refuses removal when every point is blocked', async () => {
    const { chooseVehicleRemovalExit } = await import('@/game/vehicles/gtaVehicleInteraction');
    const seat = fixture();
    const state = createVehicleInteraction('traffic', seat, seat.entrances[0], new THREE.Vector3(), new THREE.Quaternion(), duration)!;
    expect(chooseVehicleRemovalExit(state, pose, (point) => point.distanceTo(seat.position) < 0.01)?.equals(seat.position)).toBe(true);
    expect(chooseVehicleRemovalExit(state, pose, () => false)).toBeNull();
  });
});
