import { describe, expect, it } from 'vitest';

import { buildRoadElevationProfiles } from '@/world/roads/roadElevationProfile';
import { atGradeCarriagewayTest } from '@/world/threeWorld';
import type { WorldRoad } from '@/world/types';

const way = (id: string, points: Array<[number, number]>, patch: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'primary', width: 8, points: points.map(([x, z]) => ({ x, z })), ...patch,
});

/** A tunnel along x = 0 from z = 0 to 200, with a dug approach south of it to z = -150. */
const approach = way('south', [[0, -150], [0, 0]]);
const tube = way('tube', [[0, 0], [0, 200]], { structure: 'tunnel' });

function test(streets: WorldRoad[]) {
  const roads = [approach, tube, ...streets];
  const profiles = buildRoadElevationProfiles(roads, [], { drivableTunnel: (road) => road.structure === 'tunnel' });
  const ways = [...profiles.values()].filter((profile) => profile.tunnel)
    .map((profile) => ({ id: profile.roadId, width: profile.width, profile }));
  return atGradeCarriagewayTest(roads, profiles, ways);
}

describe('atGradeCarriagewayTest', () => {
  it('counts a street crossing over the approach as cover, for the approach and anyone', () => {
    const covered = test([way('cross', [[-60, -100], [60, -100]])]);
    expect(covered(0, -100)).toBe(true);
    expect(covered(0, -100, 'south')).toBe(true);
    expect(covered(0, -60, 'south')).toBe(false);
  });

  it('does not count a street meeting the approach at a node as cover over it', () => {
    // A side street joining the approach at its vertex at z = -150, its start.
    const joining = way('joining', [[-60, -150], [0, -150]]);
    const covered = test([joining]);
    expect(covered(0, -148, 'south')).toBe(false);
    // Asked with no way, it is still a street there.
    expect(covered(0, -148)).toBe(true);
  });

  it('does not count the other carriageway of the same road, drawn overlapping it', () => {
    // Running alongside 5 m off, overlapping the approach's 8 m by 3 m.
    const twin = way('twin', [[5, 0], [5, -150]]);
    const covered = test([twin]);
    expect(covered(2, -100, 'south')).toBe(false);
    expect(covered(2, -100)).toBe(true);
  });
});
