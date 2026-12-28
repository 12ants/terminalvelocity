import { describe, expect, it } from 'vitest';
import { freeSeat, seatCapacity, seatPosition, seatStatus, standingClaims } from '@/game/multiplayer/vehicleSeats';

describe('seatCapacity', () => {
  it('sizes the seats to the vehicle', () => {
    expect(seatCapacity('traffic')).toBe(4);
    expect(seatCapacity('winnebago')).toBe(6);
    expect(seatCapacity('airplane')).toBe(2);
    expect(seatCapacity('traffic', 3.6)).toBe(4);
    expect(seatCapacity('traffic', 6)).toBe(6);
    expect(seatCapacity('traffic', 11)).toBe(10);
    expect(seatCapacity('horse')).toBe(1);
  });
});

describe('seatPosition', () => {
  it('mirrors the partner seat and stacks rows behind', () => {
    const driver = { x: 0.4, y: 0.5, z: 0.2 };
    expect(seatPosition(driver, 0)).toEqual(driver);
    expect(seatPosition(driver, 1)).toEqual({ x: -0.4, y: 0.5, z: 0.2 });
    expect(seatPosition(driver, 2).z).toBeCloseTo(0.2 - 0.95);
    expect(seatPosition(driver, 3).x).toBe(-0.4);
  });

  it('puts a centre-seated pilot’s partner beside, not on, them', () => {
    const partner = seatPosition({ x: 0, y: 1, z: 0 }, 1);
    expect(partner.x).toBeGreaterThan(0.5);
  });
});

describe('standingClaims', () => {
  const capacity = () => 4;
  it('gives a seat taken twice to the lower id, on every page alike', () => {
    const a = { id: 'aaa', owner: 'd', seat: 1 };
    const b = { id: 'bbb', owner: 'd', seat: 1 };
    expect([...standingClaims([a, b], capacity).keys()]).toEqual(['aaa']);
    expect([...standingClaims([b, a], capacity).keys()]).toEqual(['aaa']);
  });

  it('ignores the driver’s seat and seats the vehicle lacks', () => {
    const claims = [
      { id: 'a', owner: 'd', seat: 0 }, { id: 'b', owner: 'd', seat: 4 }, { id: 'c', owner: 'd', seat: 3 },
    ];
    expect([...standingClaims(claims, capacity).keys()]).toEqual(['c']);
  });

  it('keeps the same seat of two vehicles apart', () => {
    const claims = [{ id: 'a', owner: 'd1', seat: 1 }, { id: 'b', owner: 'd2', seat: 1 }];
    expect(standingClaims(claims, capacity).size).toBe(2);
  });
});

describe('freeSeat', () => {
  it('finds the lowest seat nobody holds, and null when full', () => {
    const standing = standingClaims([{ id: 'a', owner: 'd', seat: 1 }, { id: 'b', owner: 'd', seat: 2 }], () => 4);
    expect(freeSeat('d', 4, standing)).toBe(3);
    const full = standingClaims([1, 2, 3].map((seat) => ({ id: `p${seat}`, owner: 'd', seat })), () => 4);
    expect(freeSeat('d', 4, full)).toBeNull();
    expect(freeSeat('other', 4, full)).toBe(1);
  });
});

describe('seatStatus', () => {
  const standing = (...claims: Array<[string, string, number]>) => new Map(claims.map(([id, owner, seat]) => [id, { id, owner, seat }]));
  it('sits while the board holds the claim', () => {
    expect(seatStatus('me', { o: 'drv', i: 1 }, true, standing(['me', 'drv', 1]))).toBe('sit');
  });
  it('waits, rather than getting out, while the board has not heard of the claim yet', () => {
    expect(seatStatus('me', { o: 'drv', i: 1 }, true, standing())).toBe('pending');
  });
  it('loses the seat to someone else standing on it, and with the ride', () => {
    expect(seatStatus('me', { o: 'drv', i: 1 }, true, standing(['you', 'drv', 1]))).toBe('lost');
    expect(seatStatus('me', { o: 'drv', i: 1 }, false, standing(['me', 'drv', 1]))).toBe('gone');
  });
});
