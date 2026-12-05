import { describe, expect, it } from 'vitest';
import { INTERPOLATION_DELAY_MS, SnapshotBuffer, TELEPORT_METERS } from '@/game/multiplayer/snapshotBuffer';

function sampled(buffer: SnapshotBuffer, now: number) {
  const out = { x: 0, y: 0, z: 0, h: 0 };
  expect(buffer.sampleAt(now, out)).toBe(true);
  return out;
}

describe('SnapshotBuffer', () => {
  it('has nothing to draw until a sample arrives', () => {
    expect(new SnapshotBuffer().sampleAt(1000, { x: 0, y: 0, z: 0, h: 0 })).toBe(false);
  });

  it('draws the peer the delay in the past, between the samples either side', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 1000, x: 0, y: 0, z: 0, h: 0 });
    buffer.push({ t: 1100, x: 10, y: 2, z: -10, h: 0 });
    const at = sampled(buffer, 1050 + INTERPOLATION_DELAY_MS);
    expect(at.x).toBeCloseTo(5);
    expect(at.y).toBeCloseTo(1);
    expect(at.z).toBeCloseTo(-5);
  });

  it('turns the short way round through ±π', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 0, x: 0, y: 0, z: 0, h: Math.PI - 0.1 });
    buffer.push({ t: 100, x: 0, y: 0, z: 0, h: -Math.PI + 0.1 });
    const { h } = sampled(buffer, 50 + INTERPOLATION_DELAY_MS);
    expect(Math.abs(h)).toBeCloseTo(Math.PI);
  });

  it('coasts briefly past the newest sample, then holds', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 0, x: 0, y: 0, z: 0, h: 0 });
    buffer.push({ t: 100, x: 1, y: 0, z: 0, h: 0 });
    expect(sampled(buffer, 150 + INTERPOLATION_DELAY_MS).x).toBeCloseTo(1.5);
    const far = sampled(buffer, 10_000).x;
    expect(far).toBeCloseTo(3.5);
    expect(sampled(buffer, 20_000).x).toBe(far);
  });

  it('is a function of the clock alone: sampling twice changes nothing', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 0, x: 0, y: 0, z: 0, h: 0 });
    buffer.push({ t: 100, x: 4, y: 0, z: 0, h: 1 });
    const first = sampled(buffer, 300);
    expect(sampled(buffer, 300)).toEqual(first);
  });

  it('drops a sample older than the newest', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 100, x: 1, y: 0, z: 0, h: 0 });
    buffer.push({ t: 50, x: 99, y: 0, z: 0, h: 0 });
    expect(buffer.size).toBe(1);
  });

  it('cuts to a teleport instead of streaking across the city', () => {
    const buffer = new SnapshotBuffer();
    buffer.push({ t: 0, x: 0, y: 0, z: 0, h: 0 });
    buffer.push({ t: 100, x: TELEPORT_METERS * 10, y: 0, z: 0, h: 0 });
    expect(buffer.size).toBe(1);
    expect(sampled(buffer, 50 + INTERPOLATION_DELAY_MS).x).toBe(TELEPORT_METERS * 10);
  });
});
