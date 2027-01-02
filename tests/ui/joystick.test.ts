import { describe, expect, it } from 'vitest';
import { readStick } from '@/ui/joystick';

const RING = 160;
const TRAVEL = 64;

describe('readStick', () => {
  it('reaches full ahead and full lock at the rim, and no further past it', () => {
    expect(readStick(0, -TRAVEL, RING).forward).toBeCloseTo(1, 6);
    expect(readStick(-TRAVEL, 0, RING).turn).toBeCloseTo(1, 6);
    const past = readStick(300, 0, RING);
    expect(past.turn).toBeCloseTo(-1, 6);
    expect(past.x).toBeCloseTo(TRAVEL, 6);
  });

  it('steers gently near the centre', () => {
    expect(readStick(-TRAVEL / 2, 0, RING).turn).toBeLessThan(0.3);
    expect(readStick(-TRAVEL / 2, 0, RING).turn).toBeGreaterThan(0.1);
  });

  it('starts from nothing at the edge of the dead zone', () => {
    expect(readStick(0, -TRAVEL * 0.14, RING).forward).toBe(0);
    const leaving = readStick(0, -TRAVEL * 0.17, RING).forward;
    expect(leaving).toBeGreaterThan(0);
    expect(leaving).toBeLessThan(0.05);
  });

  it('does not brake a hard turn held a little low, nor steer a push held a little aside', () => {
    expect(readStick(-TRAVEL, 7, RING).forward).toBe(0);
    expect(readStick(7, -TRAVEL, RING).turn).toBe(0);
  });

  it('keeps a diagonal push above a horse\'s canter', () => {
    expect(readStick(TRAVEL, -TRAVEL, RING).forward).toBeGreaterThan(0.6);
  });

  it('scales the travel with the ring', () => {
    expect(readStick(0, -32, 80).forward).toBeCloseTo(1, 6);
    expect(readStick(0, -TRAVEL, 0).forward).toBeCloseTo(1, 6);
  });
});
