import { describe, expect, it } from 'vitest';
import {
  APPROACH_GIVE_UP_SECONDS, beginApproach, planAroundBox, segmentCrossesBox, stepApproach,
} from '@/game/player/approachPath';

const CAR = { halfWidth: 1, halfLength: 2.2 };
const CLEARANCE = 0.4;
const DOOR = { x: 1.7, z: 0.3 };

function routeLength(from: { x: number; z: number }, route: Array<{ x: number; z: number }>): number {
  let length = 0;
  let previous = from;
  for (const point of route) {
    length += Math.hypot(point.x - previous.x, point.z - previous.z);
    previous = point;
  }
  return length;
}

/** Whether any leg of the route cuts through the car grown by the clearance. */
function cutsThrough(from: { x: number; z: number }, route: Array<{ x: number; z: number }>): boolean {
  let previous = from;
  for (const point of route) {
    if (segmentCrossesBox(previous, point, CAR.halfWidth + CLEARANCE, CAR.halfLength + CLEARANCE)) return true;
    previous = point;
  }
  return false;
}

describe('segmentCrossesBox', () => {
  it('tells a line through the box from one that misses or only runs along it', () => {
    expect(segmentCrossesBox({ x: -3, z: 0 }, { x: 3, z: 0 }, 1, 1)).toBe(true);
    expect(segmentCrossesBox({ x: -3, z: 2 }, { x: 3, z: 2 }, 1, 1)).toBe(false);
    // Along a side, and through a corner only: neither is inside.
    expect(segmentCrossesBox({ x: -3, z: 1 }, { x: 3, z: 1 }, 1, 1)).toBe(false);
    expect(segmentCrossesBox({ x: 0, z: 2 }, { x: 2, z: 0 }, 1, 1)).toBe(false);
    // Stopping short of it.
    expect(segmentCrossesBox({ x: -3, z: 0 }, { x: -1.5, z: 0 }, 1, 1)).toBe(false);
  });
});

describe('planAroundBox', () => {
  it('walks straight to a door on the near side', () => {
    expect(planAroundBox({ x: 3.5, z: -1 }, DOOR, CAR, CLEARANCE)).toEqual([DOOR]);
  });

  it('walks round the shorter end to a door on the far side, never through the car', () => {
    // Level with the front half on the far side: round the bonnet is shorter.
    const fromFront = { x: -2.5, z: 1.5 };
    const front = planAroundBox(fromFront, DOOR, CAR, CLEARANCE);
    expect(front[front.length - 1]).toEqual(DOOR);
    expect(front.length).toBeGreaterThan(1);
    expect(front.every((point, index) => index === front.length - 1 || point.z > CAR.halfLength)).toBe(true);
    expect(cutsThrough(fromFront, front)).toBe(false);

    // Level with the boot: round the back.
    const fromBack = { x: -2.5, z: -2 };
    const back = planAroundBox(fromBack, DOOR, CAR, CLEARANCE);
    expect(back.every((point, index) => index === back.length - 1 || point.z < -CAR.halfLength)).toBe(true);
    expect(cutsThrough(fromBack, back)).toBe(false);
  });

  it('takes the shortest of the ways round', () => {
    const from = { x: -2.5, z: 1.5 };
    const route = planAroundBox(from, DOOR, CAR, CLEARANCE);
    // Round the other end, for comparison.
    const corner = CAR.halfLength + CLEARANCE + 0.05;
    const side = CAR.halfWidth + CLEARANCE + 0.05;
    const longWay = [{ x: -side, z: -corner }, { x: side, z: -corner }, DOOR];
    expect(routeLength(from, route)).toBeLessThan(routeLength(from, longWay));
  });

  it('goes straight in when there is nothing to walk round', () => {
    // Pressed against the bodywork already, inside the clearance.
    expect(planAroundBox({ x: -1.2, z: 0 }, DOOR, CAR, CLEARANCE)).toEqual([DOOR]);
  });
});

describe('stepApproach', () => {
  it('walks toward each waypoint in turn and arrives at the door', () => {
    const walk = beginApproach([{ x: 0, z: 3 }, DOOR]);
    const first = stepApproach(walk, { x: -2, z: 3 }, 0.1);
    expect(first).toEqual({ arrived: false, target: { x: 0, z: 3 } });
    // Within a stride of the corner: on to the door.
    const second = stepApproach(walk, { x: -0.2, z: 3 }, 0.1);
    expect(second).toEqual({ arrived: false, target: DOOR });
    expect(stepApproach(walk, { x: DOOR.x - 0.1, z: DOOR.z }, 0.1)).toEqual({ arrived: true });
  });

  it('gives up walking and gets in once the walk has gone on too long', () => {
    const walk = beginApproach([DOOR]);
    expect(stepApproach(walk, { x: 5, z: 5 }, APPROACH_GIVE_UP_SECONDS - 0.01).arrived).toBe(false);
    expect(stepApproach(walk, { x: 5, z: 5 }, 0.02).arrived).toBe(true);
  });
});
