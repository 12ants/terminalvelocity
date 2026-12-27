import { describe, expect, it } from 'vitest';

import { approachPavementsJob } from '@/world/roads/approachPavements';
import type { SurfaceWay } from '@/world/roads/roadSurface';
import type { LocalPoint } from '@/world/types';

const street = (points: LocalPoint[], pavement = 0): SurfaceWay => ({ points, halfWidth: 4, layer: 'carriageway', pavement });

/** A walked deck lands at the origin, coming from the east. */
const landing = { points: [{ x: 0, z: 0 }, { x: 10, z: 0 }], halfWidth: 4 };

function carried(ways: SurfaceWay[]): SurfaceWay[] {
  const job = approachPavementsJob([landing], ways);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

/** From where to where along x there is a pavement. */
const pavedFrom = (ways: SurfaceWay[]) => ways.filter(({ pavement }) => pavement > 0)
  .map(({ points }) => [points[0].x, points[points.length - 1].x]);

describe('the pavement on from a bridge', () => {
  it('goes on over the ground up to a street that has one', () => {
    const town = street([{ x: -90, z: 0 }, { x: -200, z: 0 }], 5.8);
    const ways = carried([street([{ x: 0, z: 0 }, { x: -40, z: 0 }]), street([{ x: -40, z: 0 }, { x: -90, z: 0 }]), town]);
    expect(pavedFrom(ways)).toEqual([[0, -40], [-40, -90], [-90, -200]]);
    // The town's own is left as it was.
    expect(ways).toContain(town);
  });

  it('goes the shortest way there, round a corner and not along a slip road', () => {
    const cross = street([{ x: -40, z: 0 }, { x: -40, z: 60 }]);
    const slip: SurfaceWay = { ...street([{ x: -40, z: 0 }, { x: -40, z: -30 }]), unwalked: true };
    const ways = carried([
      street([{ x: 0, z: 0 }, { x: -40, z: 0 }]), cross, slip,
      street([{ x: -40, z: 60 }, { x: -90, z: 60 }], 5.8), street([{ x: -40, z: -30 }, { x: -90, z: -30 }], 5.8),
    ]);
    expect(ways.find(({ points }) => points[1].z === 60)!.pavement).toBeGreaterThan(0);
    expect(ways).toContain(slip);
  });

  it('turns either way at the first corner, one for each side of the bridge', () => {
    const left = street([{ x: -40, z: 0 }, { x: -40, z: 60 }]);
    const right = street([{ x: -40, z: 0 }, { x: -40, z: -100 }]);
    const ways = carried([
      street([{ x: 0, z: 0 }, { x: -40, z: 0 }]), left, right,
      street([{ x: -40, z: 60 }, { x: -90, z: 60 }], 5.8), street([{ x: -40, z: -100 }, { x: -90, z: -100 }], 5.8),
    ]);
    expect(ways.filter(({ pavement }) => pavement === 0)).toEqual([]);
  });

  it('ends at the corner of the first street that crosses it, with none in reach', () => {
    const long = street([{ x: 0, z: 0 }, { x: -40, z: 0 }, { x: -80, z: 0 }, { x: -900, z: 0 }]);
    const cross = street([{ x: -80, z: -50 }, { x: -80, z: 0 }, { x: -80, z: 50 }]);
    const ways = carried([long, cross]);
    expect(pavedFrom(ways)).toEqual([[0, -80]]);
    // The rest of it goes on without.
    expect(ways.filter(({ pavement }) => pavement === 0).map(({ points }) => points.length)).toEqual([2, 3]);
  });

  it('is found on a street with no vertex where the deck lands', () => {
    expect(pavedFrom(carried([street([{ x: 6, z: 0 }, { x: -60, z: 0 }]), street([{ x: -60, z: 0 }, { x: -60, z: 80 }], 5.8)])))
      .toContainEqual([6, -60]);
  });

  it('goes no further than a walk along a country road', () => {
    const points = Array.from({ length: 41 }, (_, at) => ({ x: 0 - at * 20, z: 0 }));
    const [[from, to]] = pavedFrom(carried([street(points)]));
    expect(from).toBe(0);
    expect(to).toBeLessThan(-200);
    expect(to).toBeGreaterThan(-300);
  });

  it('changes nothing where the ground has a pavement already', () => {
    const ways = [street([{ x: 0, z: 0 }, { x: -40, z: 0 }], 5.8)];
    expect(carried(ways)).toBe(ways);
  });
});
