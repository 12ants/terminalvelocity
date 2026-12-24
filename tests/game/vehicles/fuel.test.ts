import { describe, expect, it } from 'vitest';
import {
  burnFuel, dryControls, fuelReading, GAS_CAN_LITRES, leftoverFuel, pourCan, sameFuelReading, TANKS,
} from '@/game/vehicles/fuel';
import type { GtaVehicleControls } from '@/game/vehicles/gtaFlight';

const CONTROLS: GtaVehicleControls = { forward: 0, turn: 0.5, boost: false, brake: false, climb: 0 };

describe('burning gas', () => {
  it('gets a full car some ten minutes of road, half that on Shift, and hours of idling', () => {
    const minutes = (controls: GtaVehicleControls) => TANKS.traffic.litres / (TANKS.traffic.litres - burnFuel('traffic', TANKS.traffic.litres, controls, 1)) / 60;
    const flatOut = minutes({ ...CONTROLS, forward: 1 });
    expect(flatOut).toBeGreaterThan(8);
    expect(flatOut).toBeLessThan(13);
    expect(minutes({ ...CONTROLS, forward: 1, boost: true })).toBeLessThan(flatOut * 0.6);
    expect(minutes(CONTROLS)).toBeGreaterThan(60);
  });

  it('never goes under empty', () => {
    expect(burnFuel('traffic', 0.001, { ...CONTROLS, forward: 1 }, 1)).toBe(0);
  });

  it('burns an airplane by its throttle and not its stick', () => {
    const cruise = burnFuel('airplane', 50, { ...CONTROLS, forward: 1 }, 1);
    expect(cruise).toBeCloseTo(burnFuel('airplane', 50, CONTROLS, 1));
    expect(burnFuel('airplane', 50, { ...CONTROLS, boost: true }, 1)).toBeLessThan(cruise);
  });
});

describe('a dry tank', () => {
  it('stops a car pulling either way, and leaves it its steering and brakes', () => {
    expect(dryControls('traffic', { ...CONTROLS, forward: 1, boost: true }, 10)).toEqual({ ...CONTROLS, forward: 0 });
    expect(dryControls('traffic', { ...CONTROLS, forward: -1 }, 0)).toMatchObject({ forward: 0 });
    // Pulled back while rolling on is the brake, not reverse.
    expect(dryControls('traffic', { ...CONTROLS, forward: -1, brake: true }, 10)).toMatchObject({ forward: -1, brake: true, turn: 0.5 });
  });

  it('brings a helicopter down under control, and leaves an airplane to glide', () => {
    expect(dryControls('helicopter', { ...CONTROLS, forward: 1, climb: 1, boost: true }, 0)).toMatchObject({ forward: 1, climb: -1, boost: false });
    expect(dryControls('airplane', { ...CONTROLS, forward: -1, boost: true }, 40)).toMatchObject({ forward: -1, boost: false });
  });
});

describe('gas cans', () => {
  it('pour in whole, and not into a tank with no room', () => {
    expect(pourCan('traffic', 0)).toBe(GAS_CAN_LITRES);
    expect(pourCan('traffic', TANKS.traffic.litres - 6)).toBe(TANKS.traffic.litres);
    expect(pourCan('traffic', TANKS.traffic.litres - 1)).toBeNull();
  });

  it('are counted on the gauge, which reads empty only when it is', () => {
    expect(fuelReading('traffic', 0.01, 2)).toEqual({ percent: 1, low: true, empty: false, cans: 2, room: true });
    expect(fuelReading('traffic', 0, 0)).toMatchObject({ percent: 0, empty: true });
    expect(fuelReading('traffic', TANKS.traffic.litres, 1)).toMatchObject({ percent: 100, low: false, room: false });
    const reading = fuelReading('traffic', 20, 1);
    expect(sameFuelReading(reading, fuelReading('traffic', 20.01, 1))).toBe(true);
    expect(sameFuelReading(reading, null)).toBe(false);
  });

  it('are seldom needed at once: a parked car has some gas in it, and never a full tank', () => {
    expect(leftoverFuel(0)).toBeGreaterThan(5);
    expect(leftoverFuel(1)).toBeLessThan(TANKS.traffic.litres * 0.7);
  });
});
