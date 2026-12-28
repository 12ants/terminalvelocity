import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  blastShare, landingPoint, stepProjectile, throwSpeed, THROW_LOFT, type FlightCast, type Projectile,
} from '@/game/combat/explosives';

const DT = 1 / 60;
const fly = (kind: Projectile['kind'], velocity: THREE.Vector3, burstsAt: number): Projectile => ({
  kind, velocity, burstsAt, position: new THREE.Vector3(0, 1.3, 0), bornAt: 0, drawnFrom: new THREE.Vector3(),
});
/** Flat ground at 0, and a wall across z = 10. */
const ground: FlightCast = (from, way, distance) => {
  const down = way.y < 0 ? from.y / -way.y : Infinity;
  const wall = way.z > 0 && from.z <= 10 ? (10 - from.z) / way.z : Infinity;
  const nearest = Math.min(down, wall);
  if (nearest > distance) return null;
  return { distance: nearest, normal: down < wall ? { x: 0, y: 1, z: 0 } : { x: 0, y: 0, z: -1 } };
};
const run = (projectile: Projectile, cast: FlightCast, limit = 10) => {
  for (let now = DT; now < limit; now += DT) if (stepProjectile(projectile, now, DT, cast)) return now;
  return null;
};

describe('a rocket', () => {
  it('flies straight, and goes off on the first thing it meets', () => {
    const rocket = fly('rocket', new THREE.Vector3(0, 0, 48), 5);
    expect(run(rocket, ground)).toBeCloseTo(10 / 48, 1);
    expect(rocket.position.z).toBeLessThan(10);
    expect(rocket.position.z).toBeGreaterThan(9.8);
    expect(rocket.position.y).toBeCloseTo(1.3, 6);
  });

  it('goes off on its own when it has gone as far as it goes', () => {
    expect(run(fly('rocket', new THREE.Vector3(0, 0, 48), 2), () => null)).toBeCloseTo(2, 1);
  });
});

describe('a grenade', () => {
  it('bounces, comes to rest on the ground and waits for its fuse', () => {
    const grenade = fly('grenade', new THREE.Vector3(0, 3, 6), 4);
    expect(run(grenade, ground)).toBeCloseTo(4, 1);
    expect(grenade.velocity.length()).toBe(0);
    expect(grenade.position.y).toBeGreaterThan(0);
    expect(grenade.position.y).toBeLessThan(0.15);
  });

  it('comes back off a wall', () => {
    const grenade = fly('grenade', new THREE.Vector3(0, 4, 18), 2.4);
    run(grenade, ground);
    expect(grenade.position.z).toBeLessThan(10);
  });

  it('is thrown to land where it is meant to', () => {
    for (const away of [6, 12, 20]) {
      const speed = throwSpeed(away, -1.3, THROW_LOFT);
      const velocity = new THREE.Vector3(0, Math.sin(THROW_LOFT) * speed, Math.cos(THROW_LOFT) * speed);
      const landed = landingPoint(new THREE.Vector3(0, 1.3, 0), velocity, () => 0, new THREE.Vector3());
      expect(Math.abs(landed.z - away), `${away} m`).toBeLessThan(1.6);
    }
  });
});

describe('a blast', () => {
  it('spares nothing in its middle, less further out, and all past its reach', () => {
    expect(blastShare(0, 8)).toBe(1);
    expect(blastShare(2, 8)).toBe(1);
    expect(blastShare(5, 8)).toBeCloseTo(0.5, 6);
    expect(blastShare(8, 8)).toBe(0);
    expect(blastShare(20, 8)).toBe(0);
  });
});
