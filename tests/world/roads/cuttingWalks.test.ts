import { describe, expect, it } from 'vitest';

import { cuttingWalksJob } from '@/world/roads/cuttingWalks';
import type { Polygon } from '@/world/roads/polygonOps';
import { KERB_HEIGHT, type SidewalkPiece } from '@/world/roads/sidewalks';
import { buildTunnelGeometry } from '@/world/roads/tunnelGeometry';
import { planTunnels, TUNNEL_SHOULDER, type TunnelPlanContext, type TunnelWayInput } from '@/world/roads/tunnelPlan';

function run<T>(job: Generator<void, T, void>): T {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const flat: TunnelPlanContext = { groundAt: () => 0, coveredAt: () => false };

/** A dug street of its own profile: [x, height, z] at each point. */
const dug = (id: string, width: number, points: Array<[number, number, number]>): TunnelWayInput => {
  let along = 0;
  const samples = points.map(([x, height, z], at) => {
    if (at > 0) along += Math.hypot(x - points[at - 1][0], z - points[at - 1][2]);
    return { point: { x, z }, height, distanceAlong: along };
  });
  return { id, width, profile: { roadId: id, width, structure: 'ground', layer: 0, tunnel: 'approach', unresolvedCrossings: [], samples } };
};

const walksOf = (ways: TunnelWayInput[], { paved = () => true, streets = [] as Polygon[], context = flat }: {
  paved?: (roadId: string) => boolean; streets?: Polygon[]; context?: TunnelPlanContext;
} = {}) => run(cuttingWalksJob(planTunnels(ways, context), paved, [
  { box: { minX: -200, minZ: -200, maxX: 200, maxZ: 200 }, carriageway: streets, cobble: [] },
]));

/** The top of the pavement at (x, z), or null where there is none. */
function topAt(pieces: readonly SidewalkPiece[], x: number, z: number): number | null {
  for (const { top } of pieces) {
    for (let at = 0; at < top.indices.length; at += 3) {
      const [a, b, c] = [top.indices[at], top.indices[at + 1], top.indices[at + 2]];
      const area = (top.x[b] - top.x[a]) * (top.z[c] - top.z[a]) - (top.x[c] - top.x[a]) * (top.z[b] - top.z[a]);
      if (Math.abs(area) < 1e-9) continue;
      const u = ((x - top.x[a]) * (top.z[c] - top.z[a]) - (top.x[c] - top.x[a]) * (z - top.z[a])) / area;
      const v = ((top.x[b] - top.x[a]) * (z - top.z[a]) - (x - top.x[a]) * (top.z[b] - top.z[a])) / area;
      if (u >= 0 && v >= 0 && u + v <= 1) return top.y[a] + u * (top.y[b] - top.y[a]) + v * (top.y[c] - top.y[a]);
    }
  }
  return null;
}

describe('cutting walks', () => {
  // Down from 1 m under the ground to 3 m, and up again.
  const street = dug('street', 6, [[0, -1, -40], [0, -3, 0], [0, -1, 40]]);

  it('keeps a kerb along the lanes through a dip, a kerb\'s height over the road', () => {
    const walks = walksOf([street]);
    for (const side of [-1, 1]) {
      for (const [z, road] of [[-30, -1.5], [-10, -2.5], [10, -2.5], [30, -1.5]]) {
        expect(topAt(walks, side * 3.5, z)).toBeCloseTo(road + KERB_HEIGHT, 2);
        // Up to the wall, and not a hand's breadth out in the lanes.
        expect(topAt(walks, side * (3 + TUNNEL_SHOULDER - 0.05), z)).not.toBeNull();
        expect(topAt(walks, side * 2.9, z)).toBeNull();
      }
    }
    // Kerb faces along the lanes: both sides, all 80 m.
    let kerb = 0;
    for (const { faces, kerbFaces } of walks) {
      for (let at = 0; at < kerbFaces * 8; at += 8) {
        if (Math.abs(Math.abs(faces[at]) - 3) < 0.05 && Math.abs(Math.abs(faces[at + 4]) - 3) < 0.05) kerb += Math.abs(faces[at + 5] - faces[at + 1]);
      }
    }
    expect(kerb).toBeCloseTo(160, 0);
  });

  it('gives none to a road with no pavement, in a tube, or across a road\'s end', () => {
    expect(walksOf([street], { paved: () => false })).toHaveLength(0);
    expect(walksOf([dug('deep', 6, [[0, -9, -40], [0, -9, 40]])], { context: { ...flat, coveredAt: () => true } })).toHaveLength(0);
    // The wall that closes a street ending under the ground stands at the end of its lanes.
    const ending = walksOf([dug('ending', 6, [[0, -1, -40], [0, -4, 0]])]);
    expect(topAt(ending, 3.5, -10)).not.toBeNull();
    expect(topAt(ending, 0, -0.5)).toBeNull();
  });

  it('leaves the mouth of a street on the ground open', () => {
    const mouth: Polygon = { outer: [{ x: 2, z: 26 }, { x: 30, z: 26 }, { x: 30, z: 34 }, { x: 2, z: 34 }], holes: [] };
    const walks = walksOf([street], { streets: [mouth] });
    expect(topAt(walks, 3.5, 30)).toBeNull();
    expect(topAt(walks, 3.5, 25)).not.toBeNull();
    expect(topAt(walks, 3.5, 35)).not.toBeNull();
    expect(topAt(walks, -3.5, 30)).not.toBeNull();
  });

  describe('between two carriageways', () => {
    // Kerbs 1.4 m apart, the one 0.4 m over the other.
    const pair = [dug('lower', 6, [[0, -2, -40], [0, -2, 40]]), dug('upper', 6, [[7.4, -1.6, -40], [7.4, -1.6, 40]])];

    it('paves the strip whole, from the one kerb to the other', () => {
      const walks = walksOf(pair);
      let before = -2 + KERB_HEIGHT;
      for (let x = 3.05; x < 4.4; x += 0.1) {
        const top = topAt(walks, x, 5);
        expect(top).not.toBeNull();
        expect(Math.abs(top! - before)).toBeLessThan(0.05);
        before = top!;
      }
      expect(before).toBeCloseTo(-1.6 + KERB_HEIGHT, 1);
    });

    it('keeps the floor of the upper under it, and out of the lower one\'s lanes', () => {
      const floorOver = (ways: TunnelWayInput[], x: number) => {
        const { cuttingFloors } = buildTunnelGeometry(planTunnels(ways, flat));
        const p = cuttingFloors!.getAttribute('position');
        const index = cuttingFloors!.index;
        const at = (k: number) => (index ? index.getX(k) : k);
        const top = { x: [] as number[], y: [] as number[], z: [] as number[], indices: [] as number[] };
        for (let k = 0; k < p.count; k += 1) { top.x.push(p.getX(k)); top.y.push(p.getY(k)); top.z.push(p.getZ(k)); }
        const heights: number[] = [];
        for (let k = 0; k < (index ? index.count : p.count); k += 3) {
          const found = topAt([{ top: { ...top, indices: [at(k), at(k + 1), at(k + 2)] } } as unknown as SidewalkPiece], x, 5);
          if (found !== null) heights.push(found);
        }
        return Math.max(...heights);
      };
      const walks = walksOf(pair);
      for (let x = 3.05; x < 4.4; x += 0.2) expect(floorOver(pair, x)).toBeLessThan(topAt(walks, x, 5)!);
      // Run together, a fifth of a metre into each other's lanes.
      const joined = [pair[0], dug('upper', 6, [[5.8, -1.6, -40], [5.8, -1.6, 40]])];
      expect(floorOver(joined, 2.4)).toBeLessThan(-2);
    });
  });
});
