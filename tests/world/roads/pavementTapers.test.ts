import { describe, expect, it } from 'vitest';

import { pavementTapersJob } from '@/world/roads/pavementTapers';
import { planRoadSurface, planTileSidewalk, pointInPolygons, tileKerbDrops, type SurfaceWay } from '@/world/roads/roadSurface';
import type { LocalPoint } from '@/world/types';

const street = (points: LocalPoint[], pavement: number, halfWidth = 3): SurfaceWay => ({ points, halfWidth, layer: 'carriageway', pavement });
function tapersFor(ways: SurfaceWay[]): SurfaceWay[] {
  const job = pavementTapersJob(ways);
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

describe('pavement tapers', () => {
  const wide = street([{ x: 14, z: 60 }, { x: 54, z: 60 }], 5.8);
  const narrow = street([{ x: 54, z: 60 }, { x: 114, z: 60 }], 3.2);

  it('draws a wide pavement in to the narrower one its street carries on with', () => {
    const tapers = tapersFor([wide, narrow]);
    expect(tapers).toHaveLength(1);
    const plan = planRoadSurface([wide, narrow, ...tapers]);
    const sidewalk = planTileSidewalk(plan.tiles[0]);
    // How far out the paving reaches from the middle of the street, going along it.
    const reachAt = (x: number) => {
      let out = 3.1;
      while (pointInPolygons(sidewalk, x, 60 + out)) out += 0.05;
      return out;
    };
    let before = reachAt(50);
    expect(before).toBeCloseTo(8.8, 1);
    for (let x = 51; x <= 74; x += 1) {
      const here = reachAt(x);
      expect(here).toBeLessThanOrEqual(before + 0.06);
      expect(before - here).toBeLessThan(0.35);
      before = here;
    }
    expect(before).toBeCloseTo(6.2, 1);
    // The street's own paving, not a path that crosses its kerb and wants it lowered.
    expect(tileKerbDrops(plan.tiles[0])).toHaveLength(0);
  });

  it('makes none for a side street, a street of one width or one with no pavement', () => {
    const side = street([{ x: 54, z: 60 }, { x: 54, z: 110 }], 3.2);
    expect(tapersFor([wide, side])).toHaveLength(0);
    expect(tapersFor([wide, street(narrow.points as LocalPoint[], 5.8)])).toHaveLength(0);
    expect(tapersFor([wide, street(narrow.points as LocalPoint[], 0)])).toHaveLength(0);
  });
});
