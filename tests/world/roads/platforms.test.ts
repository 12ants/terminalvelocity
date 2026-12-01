import { describe, expect, it } from 'vitest';

import { railHeadLift } from '@/world/rails/railGeometry';
import { BUS_PLATFORM_RISE, planPlatforms, platformColliders, platformLineAreas, platformMarkingsGeometry, platformPieceJob, type PlatformPlan } from '@/world/roads/platforms';
import type { WorldPlaza, WorldRailway, WorldRoad } from '@/world/types';

const runJob = <T>(job: Generator<void, T, void>): T => {
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
};

/** A platform 60m along x and 6m deep, from z = 2 to z = 8. */
const platform = (id = 'p'): WorldPlaza => ({
  id,
  kind: 'platform',
  rings: [[{ x: 0, z: 2 }, { x: 60, z: 2 }, { x: 60, z: 8 }, { x: 0, z: 8 }]],
});
const track = (kind: string, z: number, extra: Partial<WorldRailway> = {}): WorldRailway => ({
  id: `${kind}:${z}`,
  kind,
  points: [{ x: -100, z }, { x: 200, z }],
  ...extra,
});
const flat = { heightAt: () => 0, contoursIn: () => [] };

describe('planPlatforms', () => {
  it('raises a platform beside a railway most of the way to a train\'s floor, along the side the track runs by', () => {
    const [plan] = planPlatforms([platform()], [track('rail', 0.2)]);
    // A train's floor is a metre over its rail heads: the platform is a short step under it.
    const railHead = railHeadLift('rail');
    expect(plan.rise).toBeGreaterThan(railHead + 0.7);
    expect(plan.rise).toBeLessThan(railHead + 1);
    // Only the long side along the track is its edge, turned so the platform is on its left.
    expect(plan.edges).toHaveLength(1);
    const [{ a, b }] = plan.edges;
    expect(a.z).toBeCloseTo(2, 5);
    expect(b.z).toBeCloseTo(2, 5);
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    // (dz, -dx) points into the platform: +z here.
    expect(-dx).toBeGreaterThan(0);
    expect(Math.abs(dz)).toBeLessThan(1e-9);
  });

  it('gives an island between two tracks both its edges, and a tram stop a low one', () => {
    const [island] = planPlatforms([platform()], [track('subway', 0.3), track('subway', 9.7)]);
    expect(island.edges).toHaveLength(2);
    const [tram] = planPlatforms([platform()], [track('tram', 0.3)]);
    expect(tram.rise).toBeLessThan(0.4);
    expect(tram.rise).toBeGreaterThan(BUS_PLATFORM_RISE);
  });

  it('leaves a platform with no track along it a kerb-high bus stop, and ignores a track in a tunnel or one beyond its end', () => {
    const beyond: WorldRailway = { id: 'x', kind: 'rail', points: [{ x: 70, z: 0.2 }, { x: 200, z: 0.2 }] };
    for (const railways of [[], [track('rail', 0.2, { structure: 'tunnel' as const })], [beyond]]) {
      const [plan] = planPlatforms([platform()], railways);
      expect(plan.rise).toBe(BUS_PLATFORM_RISE);
      expect(plan.edges).toHaveLength(0);
    }
  });

  it('plans only platforms, not squares', () => {
    expect(planPlatforms([{ ...platform(), kind: 'square' }], [track('rail', 0.2)])).toEqual([]);
  });
});

describe('platformPieceJob', () => {
  it('lays the top at its rise and stands a face down every edge, looking out of it', () => {
    const [plan] = planPlatforms([platform()], [track('rail', 0.2)]);
    const piece = runJob(platformPieceJob(plan, flat));
    expect(piece.top.y.every((y) => Math.abs(y - plan.rise) < 1e-9)).toBe(true);
    expect(piece.faces.length / 8).toBe(4);
    expect(piece.kerbFaces).toBe(4);
    for (let at = 0; at < piece.faces.length; at += 8) {
      const [ax, az, aTop, aFoot, bx, bz] = piece.faces.slice(at, at + 8);
      expect(aTop).toBeCloseTo(plan.rise, 9);
      expect(aFoot).toBeLessThan(0);
      // Its outside, the side a face looks to, is (-(bz - az), bx - ax): off the platform.
      const mx = (ax + bx) / 2 - (bz - az) * 0.01;
      const mz = (az + bz) / 2 + (bx - ax) * 0.01;
      expect(mx > 0 && mx < 60 && mz > 2 && mz < 8).toBe(false);
    }
  });
});

describe('platformMarkingsGeometry', () => {
  it('lays a coping and a line along each edge, facing up, over the top', () => {
    const [plan] = planPlatforms([platform()], [track('rail', 0.2)]);
    const geometry = platformMarkingsGeometry([plan], () => 0)!;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    expect(position.count).toBe(12);
    for (let at = 0; at < position.count; at += 1) {
      expect(position.getY(at)).toBeGreaterThan(plan.rise);
      expect(position.getY(at)).toBeLessThan(plan.rise + 0.05);
      // On the platform, within a metre of its edge at z = 2.
      expect(position.getZ(at)).toBeGreaterThanOrEqual(2);
      expect(position.getZ(at)).toBeLessThan(3);
      expect(normal.getY(at)).toBeGreaterThan(0.99);
    }
    const none: PlatformPlan = { ...plan, edges: [] };
    expect(platformMarkingsGeometry([none], () => 0)).toBeNull();
  });

  it('follows the ground it is given', () => {
    const [plan] = planPlatforms([platform()], [track('rail', 0.2)]);
    const geometry = platformMarkingsGeometry([plan], (x: number) => x / 10)!;
    const position = geometry.getAttribute('position');
    for (let at = 0; at < position.count; at += 1) {
      expect(position.getY(at) - position.getX(at) / 10).toBeCloseTo(plan.rise + 0.012, 6);
    }
  });
});

describe('platformColliders', () => {
  it('stands a platform along a track as a solid box from under the ground to its top', () => {
    const [plan] = planPlatforms([platform()], [track('rail', 0.2)]);
    const colliders = platformColliders(plan, () => 2);
    expect(colliders).toHaveLength(1);
    const [box] = colliders;
    expect(box.position.y + box.halfExtents.y).toBeCloseTo(2 + plan.rise, 6);
    expect(box.position.y - box.halfExtents.y).toBeLessThan(2);
    // The 60 by 6 outline, whichever way round the box is turned.
    const extents = [box.halfExtents.x, box.halfExtents.z].sort((a, b) => a - b);
    expect(extents[0]).toBeCloseTo(3, 1);
    expect(extents[1]).toBeCloseTo(30, 1);
    expect(box.position.x).toBeCloseTo(30, 1);
    expect(box.position.z).toBeCloseTo(5, 1);
  });

  it('gives a bus stop\'s kerb-high platform none', () => {
    const [plan] = planPlatforms([platform()], []);
    expect(platformColliders(plan, () => 0)).toEqual([]);
  });
});

describe('platformLineAreas', () => {
  const line = (z: number, extra: Partial<WorldRoad> = {}): WorldRoad => ({
    id: `platform:${z}`, kind: 'path', width: 2, platform: true,
    points: [{ x: 10, z }, { x: 40, z }, { x: 70, z }],
    ...extra,
  });
  const zsOf = (area: WorldPlaza) => area.rings[0].map((point) => Number(point.z.toFixed(6)));

  it('raises a platform line beside a track along the track, from its edge out, whichever line of it was drawn', () => {
    // Drawn down the platform's edge (2m off the track) or its middle (4m off): the same platform.
    for (const z of [2, 4]) {
      const [area] = platformLineAreas([line(z)], [track('rail', 0)]);
      expect(area.kind).toBe('platform');
      expect(Math.min(...zsOf(area))).toBeCloseTo(1.7, 6);
      expect(Math.max(...zsOf(area))).toBeCloseTo(5.7, 6);
    }
    // On the other side of the track, the other way.
    const [south] = platformLineAreas([line(-3)], [track('rail', 0)]);
    expect(Math.max(...zsOf(south))).toBeCloseTo(-1.7, 6);
    // And planned as a platform beside it, raised.
    const [plan] = planPlatforms(platformLineAreas([line(3)], [track('rail', 0)]), [track('rail', 0)]);
    expect(plan.edges).toHaveLength(1);
    expect(plan.rise).toBeGreaterThan(BUS_PLATFORM_RISE);
  });

  it('leaves a line with no track along it, one off the ground, and a plain path, alone', () => {
    expect(platformLineAreas([line(20)], [track('rail', 0)])).toEqual([]);
    expect(platformLineAreas([line(3, { structure: 'tunnel' })], [track('rail', 0)])).toEqual([]);
    expect(platformLineAreas([{ ...line(3), platform: undefined }], [track('rail', 0)])).toEqual([]);
    expect(platformLineAreas([line(3)], [track('rail', 0, { structure: 'bridge' })])).toEqual([]);
  });
});
