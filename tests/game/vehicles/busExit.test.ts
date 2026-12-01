import { describe, expect, it } from 'vitest';

import { BUS_DOOR_BACK_Z, BUS_DOOR_FRONT_Z } from '@/game/vehicles/busModel';
import { BUS_DOOR_REACH, canGetOffAtDoor, isNearBusDoor } from '@/game/vehicles/busExit';

const atDoor = { x: -0.5, z: (BUS_DOOR_BACK_Z + BUS_DOOR_FRONT_Z) / 2 };

describe('isNearBusDoor', () => {
  it('holds level with the doorway and just past either end of it', () => {
    expect(isNearBusDoor(atDoor)).toBe(true);
    expect(isNearBusDoor({ x: 0.5, z: atDoor.z })).toBe(true);
    expect(isNearBusDoor({ x: 0, z: BUS_DOOR_BACK_Z - BUS_DOOR_REACH + 0.01 })).toBe(true);
    expect(isNearBusDoor({ x: 0, z: BUS_DOOR_FRONT_Z + BUS_DOOR_REACH - 0.01 })).toBe(true);
  });

  it('does not reach the middle of the bus, where a ride starts the rider', () => {
    expect(isNearBusDoor({ x: 0, z: 0 })).toBe(false);
    expect(isNearBusDoor({ x: 0, z: -4.5 })).toBe(false);
  });
});

describe('canGetOffAtDoor', () => {
  it('is up aboard a driving bus with the rider at the door', () => {
    expect(canGetOffAtDoor('bus', 'driving', true, 'released', 'chase', atDoor)).toBe(true);
    expect(canGetOffAtDoor('bus', 'driving', true, 'idle', 'cinematic', atDoor)).toBe(true);
  });

  it('is down during the opening film, in freecam, and once the bus is pulling in', () => {
    expect(canGetOffAtDoor('bus', 'driving', true, 'holding', 'cinematic', atDoor)).toBe(false);
    expect(canGetOffAtDoor('bus', 'driving', true, 'released', 'freecam', atDoor)).toBe(false);
    expect(canGetOffAtDoor('bus', 'braking', true, 'released', 'chase', atDoor)).toBe(false);
    expect(canGetOffAtDoor('bus', 'driving', false, 'released', 'chase', atDoor)).toBe(false);
    expect(canGetOffAtDoor('foot', 'driving', true, 'released', 'chase', atDoor)).toBe(false);
  });
});
