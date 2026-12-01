import { describe, expect, it } from 'vitest';
import { inferDrivingSide, inferDrivingSideJob } from '@/world/roads/drivingSide';
import type { WorldRoad } from '@/world/types';

/** A dual carriageway running north-south at `x`, its two one-way ways 12 m apart. With x
 * east and z south, traffic keeping right runs north (-z) on the east way and south on the
 * west one: the oncoming carriageway on each one's left. */
function dualCarriageway(id: string, x: number, side: 'right' | 'left'): WorldRoad[] {
  const north = [{ x: x + 6, z: 300 }, { x: x + 6, z: -300 }];
  const south = [{ x: x - 6, z: -300 }, { x: x - 6, z: 300 }];
  const east = side === 'right' ? north : south.map((point) => ({ x: point.x + 12, z: point.z }));
  const west = side === 'right' ? south : north.map((point) => ({ x: point.x - 12, z: point.z }));
  return [
    { id: `${id}:east`, kind: 'primary', width: 8, oneway: 1, points: east },
    { id: `${id}:west`, kind: 'primary', width: 8, oneway: 1, points: west },
  ];
}

describe('inferDrivingSide', () => {
  it('reads right-hand traffic off dual carriageways whose oncoming way is on the left', () => {
    expect(inferDrivingSide([...dualCarriageway('a', 0, 'right'), ...dualCarriageway('b', 200, 'right')])).toBe('right');
  });

  it('reads left-hand traffic off the mirror of them', () => {
    expect(inferDrivingSide([...dualCarriageway('a', 0, 'left'), ...dualCarriageway('b', 200, 'left')])).toBe('left');
  });

  it('takes a way drawn against its direction of travel as it is driven', () => {
    const roads = dualCarriageway('a', 0, 'right').map((road) => ({ ...road, oneway: -1 as const, points: road.points.slice().reverse() }));
    expect(inferDrivingSide(roads)).toBe('right');
  });

  it('says nothing where there are no dual carriageways, or the vote is split', () => {
    const twoWay: WorldRoad[] = dualCarriageway('a', 0, 'right').map((road) => ({ ...road, oneway: undefined }));
    expect(inferDrivingSide(twoWay)).toBeNull();
    expect(inferDrivingSide([...dualCarriageway('a', 0, 'right'), ...dualCarriageway('b', 200, 'left')])).toBeNull();
  });

  it('gives the same in slices', () => {
    const roads = Array.from({ length: 30 }, (_, index) => dualCarriageway(`d${index}`, index * 100, 'left')).flat();
    const job = inferDrivingSideJob(roads.slice());
    let step = job.next();
    let slices = 0;
    while (!step.done) {
      slices += 1;
      step = job.next();
    }
    expect(slices).toBeGreaterThan(0);
    expect(step.value).toBe('left');
  });
});
