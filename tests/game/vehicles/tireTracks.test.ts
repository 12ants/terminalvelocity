import { describe, expect, it } from 'vitest';

import { applyCarControls, CAR_COM_HEIGHT, createCarVehicle } from '@/game/vehicles/carPhysics';
import { createTireTracks, TRACK_LIFE, TRACK_POOL, type TireTracks } from '@/game/vehicles/tireTracks';
import { createPhysicsWorld } from '@/physics/world';

const DT = 1 / 60;

interface Input { forward: number; turn?: number; brake?: boolean }

/** The game's own car on flat ground, laying tracks as the runtime has it do. */
function rig(softnessAt: (x: number, z: number) => number | null) {
  const world = createPhysicsWorld();
  const vehicle = createCarVehicle();
  vehicle.chassis.position.set(0, CAR_COM_HEIGHT, 0);
  world.addBody(vehicle.chassis);
  world.addVehicle(vehicle);
  const tracks: TireTracks = createTireTracks();
  const ground = { body: world.ground, heightAt: world.groundHeightAt, softnessAt };
  let now = 0;
  let path = 0;
  return {
    path: () => path,
    vehicle,
    tracks,
    drive(seconds: number, { forward, turn = 0, brake = false }: Input) {
      for (let tick = 0; tick < Math.round(seconds / DT); tick += 1) {
        applyCarControls(vehicle, { forward, turn, brake, boost: false }, DT);
        world.step(DT);
        now += DT;
        path += vehicle.chassis.linearVelocity.length() * DT;
        tracks.lay(vehicle, ground, now);
      }
      tracks.update(now);
    },
    later(seconds: number) {
      now += seconds;
      tracks.update(now);
    },
  };
}

describe('tire tracks', () => {
  it('prints soft ground wherever a wheel rolls, two lines when driven straight', () => {
    const { tracks, vehicle, drive } = rig(() => 1);
    drive(3, { forward: 1 });
    const metres = vehicle.chassis.position.z;
    expect(metres).toBeGreaterThan(10);
    // The rear pair alone: the front's prints are under theirs.
    expect(tracks.laid()).toBeGreaterThan(metres * 2);
    expect(tracks.laid()).toBeLessThan(metres * 4.2);
    expect(tracks.mesh.visible).toBe(true);
  });

  it('draws the front wheels as well once they leave the rear ones\' line', () => {
    const straight = rig(() => 1);
    straight.drive(3, { forward: 0.4 });
    const bend = rig(() => 1);
    bend.drive(3, { forward: 0.4, turn: 1 });
    // By the metre: the bend is taken slower.
    const perMetre = ({ tracks, path }: ReturnType<typeof rig>) => tracks.laid() / path();
    expect(perMetre(straight)).toBeLessThan(4.2);
    expect(perMetre(bend)).toBeGreaterThan(perMetre(straight) * 1.4);
  });

  it('leaves nothing on a road driven normally, and rubber when the handbrake locks', () => {
    const { tracks, drive } = rig(() => 0);
    drive(3, { forward: 1 });
    drive(1, { forward: 0.5, turn: 0.2 });
    // A chirp off the line at most.
    const before = tracks.laid();
    expect(before).toBeLessThan(8);
    drive(1, { forward: 0, brake: true });
    expect(tracks.laid()).toBeGreaterThan(before + 10);
  });

  it('marks nothing on water, and starts no ribbon across a teleport', () => {
    const wet = rig(() => null);
    wet.drive(2, { forward: 1 });
    expect(wet.tracks.laid()).toBe(0);

    const { tracks, vehicle, drive } = rig(() => 1);
    drive(2, { forward: 1 });
    vehicle.chassis.position.x += 500;
    drive(1, { forward: 1 });
    const position = tracks.mesh.geometry.getAttribute('position');
    for (let quad = 0; quad < tracks.laid(); quad += 1) {
      expect(Math.abs(position.getX(quad * 4) - position.getX(quad * 4 + 2))).toBeLessThan(4);
    }
  });

  it('joins each quad to the one before it, close over the ground', () => {
    const { tracks, drive } = rig(() => 1);
    drive(3, { forward: 1 });
    const position = tracks.mesh.geometry.getAttribute('position');
    // Two wheels take turns, so a quad starts where the one two before it ended.
    const last = tracks.laid() - 1;
    expect(position.getZ(last * 4)).toBeCloseTo(position.getZ((last - 2) * 4 + 2), 4);
    for (let at = 0; at < tracks.laid() * 4; at += 1) {
      expect(position.getY(at)).toBeGreaterThan(0);
      expect(position.getY(at)).toBeLessThan(0.05);
    }
  });

  it('never draws more than its pool, and stops drawing once the last has faded', () => {
    const { tracks, drive, later } = rig(() => 1);
    drive(60, { forward: 1, turn: 0.3 });
    expect(tracks.laid()).toBeGreaterThan(TRACK_POOL);
    expect(tracks.mesh.geometry.drawRange.count).toBe(TRACK_POOL * 6);
    later(TRACK_LIFE + 1);
    expect(tracks.mesh.visible).toBe(false);
  });

  it('sets the tracks down on new ground, and leaves the ones on a deck alone', () => {
    const { tracks, drive } = rig(() => 1);
    drive(2, { forward: 1 });
    const position = tracks.mesh.geometry.getAttribute('position');
    const was = position.getY(0);
    // What was laid after the wheels went over to it is on it already.
    tracks.reground(() => 0, () => 12, 0);
    expect(position.getY(0)).toBe(was);
    tracks.reground(() => 0, () => 12, 2);
    expect(position.getY(0)).toBeCloseTo(12 + was, 4);
    // Now 12 m over what the terrain is said to have been: a bridge's.
    tracks.reground(() => 0, () => 5, 2);
    expect(position.getY(0)).toBeCloseTo(12 + was, 4);
  });
});
