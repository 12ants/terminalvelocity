import { describe, expect, it } from 'vitest';
import {
  BUS_DIMENSIONS,
  computeAckermannAngles,
  computeMaxSteerAngle,
  laneShift,
} from '@/game/vehicles/busGeometry';

describe('bus dimension sheet', () => {
  it('derives maxSteerAngle from the wheelbase and the turn radius', () => {
    const { wheelbase, minTurnRadius, maxSteerAngle } = BUS_DIMENSIONS;
    expect(computeMaxSteerAngle(wheelbase, minTurnRadius)).toBeCloseTo(maxSteerAngle, 10);
  });

  it('keeps the axles a positive wheelbase apart, both inside the body length', () => {
    const { frontAxleZ, rearAxleZ, wheelbase, length } = BUS_DIMENSIONS;
    expect(frontAxleZ).toBeGreaterThan(rearAxleZ);
    expect(frontAxleZ - rearAxleZ).toBeCloseTo(wheelbase, 6);
    expect(frontAxleZ).toBeLessThan(length / 2);
    expect(rearAxleZ).toBeGreaterThan(-length / 2);
  });

  it('carries a longer wheelbase than the previous tuned model implied, for a bus this long', () => {
    expect(BUS_DIMENSIONS.wheelbase).toBeGreaterThan(6);
    expect(BUS_DIMENSIONS.length).toBeGreaterThan(10);
  });
});

describe('Ackermann angles', () => {
  const { wheelbase, track } = BUS_DIMENSIONS;

  it('points both wheels straight ahead when commanded angle is zero', () => {
    expect(computeAckermannAngles(0, wheelbase, track)).toEqual({ left: 0, right: 0 });
  });

  it('gives the inner (left) wheel a sharper angle than the outer (right) wheel on a left turn', () => {
    const { left, right } = computeAckermannAngles(0.4, wheelbase, track);
    expect(left).toBeGreaterThan(0.4);
    expect(right).toBeLessThan(0.4);
    expect(right).toBeGreaterThan(0);
  });

  it('mirrors onto the right wheel on a right turn', () => {
    const { left, right } = computeAckermannAngles(-0.4, wheelbase, track);
    expect(right).toBeLessThan(-0.4);
    expect(left).toBeGreaterThan(-0.4);
    expect(left).toBeLessThan(0);
  });

  it('has both wheels converge on the same angle as track narrows towards zero', () => {
    const { left, right } = computeAckermannAngles(0.4, wheelbase, 1e-9);
    expect(left).toBeCloseTo(right, 3);
  });

  it('does not blow up at an angle steep enough to put the inner turn circle inside the track', () => {
    const { left, right } = computeAckermannAngles(BUS_DIMENSIONS.maxSteerAngle * 3, wheelbase, track);
    expect(Number.isFinite(left)).toBe(true);
    expect(Number.isFinite(right)).toBe(true);
  });
});

describe('laneShift', () => {
  it('runs the bus right of the centreline where traffic keeps right, left where it keeps left', () => {
    // Heading 0 is south, the bus's +x is east, its left: the right is -x.
    expect(laneShift('right', 1.9)).toBe(-1.9);
    expect(laneShift('left', 1.9)).toBe(1.9);
  });
});
