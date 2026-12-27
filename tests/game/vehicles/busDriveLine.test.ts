import { describe, expect, it } from 'vitest';
import { layDriveLine } from '@/game/vehicles/busDriveLine';
import { buildRideProfile, easeRideProfile, pathLength, profileSpeedLimit } from '@/game/vehicles/busRouting';
import type { LocalPoint, WorldRoad } from '@/world/types';

const road = (points: LocalPoint[], width: number): WorldRoad => ({ id: 'a', kind: 'minor', width, points });
/** Travelling along +z, the left is +x. */
const straight = [{ x: 0, z: 0 }, { x: 0, z: 200 }];
const middle = (line: LocalPoint[]) => line[Math.round(line.length / 2)];

describe('layDriveLine', () => {
  it('keeps to the side traffic drives on', () => {
    expect(middle(layDriveLine(straight, [road(straight, 9)], 'right')).x).toBeCloseTo(-1.9, 1);
    expect(middle(layDriveLine(straight, [road(straight, 9)], 'left')).x).toBeCloseTo(1.9, 1);
  });

  it('moves in from the kerb on a street too narrow for a lane each way', () => {
    const line = layDriveLine(straight, [road(straight, 6)], 'right');
    expect(middle(line).x).toBeLessThan(-1);
    // Half the bus, 1.5m, inside the 3m the street has on that side.
    expect(middle(line).x).toBeGreaterThan(-1.5);
    expect(middle(layDriveLine(straight, [road(straight, 3)], 'right')).x).toBeCloseTo(0, 1);
  });

  it('follows the street, not the junctions snapped beside it', () => {
    const snapped = Array.from({ length: 21 }, (_, index) => ({ x: index % 2 ? 0.9 : -0.9, z: index * 10 }));
    const line = layDriveLine(snapped, [road(straight, 6)], 'right').slice(20, -20);
    const across = line.map(({ x }) => x);
    expect(Math.max(...across) - Math.min(...across)).toBeLessThan(0.5);
  });

  it('turns a corner without a kink, and swings wide of the inside kerb', () => {
    const corner = [{ x: 0, z: 0 }, { x: 0, z: 100 }, { x: -100, z: 100 }];
    const line = layDriveLine(corner, [road(corner, 8)], 'right');
    let sharpest = 0;
    for (let index = 1; index < line.length - 1; index += 1) {
      const [a, b, c] = [line[index - 1], line[index], line[index + 1]];
      const [inX, inZ, outX, outZ] = [b.x - a.x, b.z - a.z, c.x - b.x, c.z - b.z];
      sharpest = Math.max(sharpest, Math.abs(Math.atan2(inX * outZ - inZ * outX, inX * outX + inZ * outZ)));
    }
    expect(sharpest).toBeLessThan(0.25);
    // Never inside the corner of the two kerbs.
    for (const { x, z } of line) expect(x < -4 && z < 96).toBe(false);
  });

  it('answers for a route of a single point', () => {
    expect(layDriveLine([{ x: 3, z: 4 }], [], 'right')).toEqual([{ x: 3, z: 4 }]);
  });
});

describe('easeRideProfile', () => {
  it('plans one speed up and one down a straight road, starting and ending at rest', () => {
    const line = layDriveLine(straight, [road(straight, 9)], 'right');
    const profile = easeRideProfile(buildRideProfile(line));
    const speeds = Array.from({ length: 400 }, (_, index) => profileSpeedLimit(profile, (index / 399) * pathLength(line)));
    const changes = speeds.slice(1).map((speed, index) => Math.sign(Math.round((speed - speeds[index]) * 1e6)));
    const turns = changes.filter((change, index) => index > 0 && change !== 0 && change === -changes.slice(0, index).reverse().find((sign) => sign !== 0)!);
    expect(speeds[0]).toBe(0);
    expect(speeds[399]).toBeCloseTo(0, 5);
    expect(turns).toHaveLength(1);
  });
});
