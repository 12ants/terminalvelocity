// Vitest suite for the hatched areas between merging carriageways
// (src/world/roads/hatchedAreas.ts), through the paint they are part of (roadMarkings.ts).
// Run: pnpm test
import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';

import { planRoadMarkingsJob, type MarkingContext, type MarkingWay } from '@/world/roads/roadMarkings';
import { CHEVRON_HALF_LENGTH } from '@/world/roads/hatchedAreas';
import type { WorldRoad } from '@/world/types';

const motorway = (id: string, points: Array<[number, number]>, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id, kind: 'motorway', width: 8, oneway: 1, points: points.map(([x, z]) => ({ x, z })), ...extra,
});

/** The points down the middle of every chevron painted, told by how long its paint is. */
function chevronPoints(ways: MarkingWay[], context: Partial<MarkingContext> = {}) {
  const job = planRoadMarkingsJob(ways, { surfaceAt: () => 0, pavedAt: () => true, ...context });
  let step = job.next();
  while (!step.done) step = job.next();
  const pointsOf = (geometry: THREE.BufferGeometry | null) => {
    const points: Array<{ x: number; y: number; z: number }> = [];
    if (!geometry) return points;
    const position = geometry.getAttribute('position');
    const uv = geometry.getAttribute('aRoadUV');
    for (let at = 0; at < position.count; at += 2) {
      if (Math.abs(uv.getX(at) - CHEVRON_HALF_LENGTH) > 1e-6) continue;
      points.push({ x: (position.getX(at) + position.getX(at + 1)) / 2, y: position.getY(at), z: (position.getZ(at) + position.getZ(at + 1)) / 2 });
    }
    return points;
  };
  return { ground: pointsOf(step.value.ground), raised: pointsOf(step.value.raised) };
}

const onGround = (road: WorldRoad): MarkingWay => ({ road, profile: null });
// Eastbound, and one that comes in from 5 m further off to run on along it: kerbs that meet
// at x = 100.
const main = motorway('main', [[0, 0], [200, 0]]);
const joining = motorway('joining', [[0, 13], [100, 8], [200, 8]]);

describe('hatched areas', () => {
  it('fills the asphalt between two carriageways that merge, from edge line to edge line', () => {
    const { ground } = chevronPoints([onGround(main), onGround(joining)]);
    expect(ground.length).toBeGreaterThan(9);
    for (const { x, z } of ground) {
      expect(x).toBeLessThan(100);
      // The main road's edge line lies 3.65 off its middle, the other's as far short of its own.
      expect(z).toBeGreaterThan(3.6);
      expect(z).toBeLessThan(13 - (x / 100) * 5 - 3.6);
    }
  });

  it('points them at the traffic, whichever way each road is drawn', () => {
    const drawnBack = motorway('main', [[200, 0], [0, 0]], { oneway: -1 });
    for (const first of [main, drawnBack]) {
      const { ground } = chevronPoints([onGround(first), onGround(joining)]);
      expect(ground.length).toBeGreaterThan(9);
      for (let at = 0; at < ground.length; at += 3) {
        const [foot, tip, other] = ground.slice(at, at + 3);
        expect(tip.x).toBeLessThan(foot.x - 0.4);
        expect(tip.x).toBeLessThan(other.x - 0.4);
      }
    }
  });

  it('lays them facing up', () => {
    const job = planRoadMarkingsJob([onGround(main), onGround(joining)], { surfaceAt: () => 0, pavedAt: () => true });
    let step = job.next();
    while (!step.done) step = job.next();
    const { ground } = step.value;
    const position = ground!.getAttribute('position');
    const index = ground!.index!;
    for (let at = 0; at < index.count; at += 3) {
      const [a, b, c] = [0, 1, 2].map((corner) => index.getX(at + corner));
      const up = (position.getZ(b) - position.getZ(a)) * (position.getX(c) - position.getX(a))
        - (position.getX(b) - position.getX(a)) * (position.getZ(c) - position.getZ(a));
      expect(up).toBeGreaterThan(0);
    }
  });

  it('leaves grass between them alone, and roads that run against each other', () => {
    expect(chevronPoints([onGround(main), onGround(joining)], { pavedAt: () => false }).ground).toHaveLength(0);
    expect(chevronPoints([onGround(main), onGround({ ...joining, oneway: -1 })]).ground).toHaveLength(0);
  });

  it('paints them on a deck at its own height, where the deck reaches', () => {
    const decked = (road: WorldRoad, reachesTo: () => boolean): MarkingWay => ({ road, profile: { liftAt: () => 6, heightAt: () => 6, reachesTo } });
    const { raised } = chevronPoints([decked(main, () => true), decked(joining, () => true)]);
    expect(raised.length).toBeGreaterThan(9);
    for (const { y } of raised) expect(y).toBeCloseTo(6.008, 3);
    expect(chevronPoints([decked(main, () => false), decked(joining, () => false)]).raised).toHaveLength(0);
    // Nor between two on different levels.
    expect(chevronPoints([decked(main, () => true), onGround(joining)]).raised).toHaveLength(0);
  });
});
