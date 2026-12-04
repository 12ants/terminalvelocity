import { describe, expect, it } from 'vitest';
import { formatClock } from '@/game/formatClock';

describe('formatClock', () => {
  it('formats a time of day as HH:MM', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(9.5)).toBe('09:30');
    expect(formatClock(12)).toBe('12:00');
    expect(formatClock(23.25)).toBe('23:15');
  });

  it('pads single-digit hours and minutes', () => {
    expect(formatClock(1.05)).toBe('01:03');
  });

  it('wraps values outside 0-24 back into range', () => {
    expect(formatClock(24)).toBe('00:00');
    expect(formatClock(25.5)).toBe('01:30');
    expect(formatClock(-1)).toBe('23:00');
  });

  it('carries a rounded-up minute into the hour', () => {
    // 23.999h is 23:59.64, which rounds to midnight, not "23:00".
    expect(formatClock(23.999)).toBe('00:00');
    // 0.9999h is 00:59.996, which rounds to 01:00.
    expect(formatClock(0.9999)).toBe('01:00');
  });
});