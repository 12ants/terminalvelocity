import { describe, expect, it } from 'vitest';
import { easeVehicleMove } from '@/game/player/vehicleMoves';

describe('vehicle moves', () => {
  it('eases each move in and out', () => {
    expect(easeVehicleMove(0)).toBe(0);
    expect(easeVehicleMove(0.5)).toBeCloseTo(0.5, 9);
    expect(easeVehicleMove(1)).toBeCloseTo(1, 9);
    expect(easeVehicleMove(2)).toBeCloseTo(1, 9);
  });
});
