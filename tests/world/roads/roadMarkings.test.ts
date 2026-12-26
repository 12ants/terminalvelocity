import { describe, expect, it } from 'vitest';
import type * as THREE from 'three';

import type { CrossingPlace } from '@/world/roads/crossingIslands';
import { planRoadMarkingsJob, takesMarkings, type MarkingWay } from '@/world/roads/roadMarkings';
import { roadLaneCentres } from '@/world/roads/roadStyle';
import type { WorldRoad } from '@/world/types';

const SURFACE = 0.05;

function plan(ways: MarkingWay[], crossings: CrossingPlace[] = [], drivingSide?: 'left' | 'right') {
  const job = planRoadMarkingsJob(ways, { surfaceAt: () => SURFACE, crossings, drivingSide });
  let step = job.next();
  while (!step.done) step = job.next();
  return step.value;
}

const ground = (road: WorldRoad): MarkingWay => ({ road, profile: null });

interface StripPoint { x: number; y: number; z: number; strength: number }

/** The middle of every pair of vertices of a paint geometry: points along its lines, or
 * along the wheel tracks under them. */
function linePoints(geometry: THREE.BufferGeometry | null, tracks = false): StripPoint[] {
  if (!geometry) return [];
  const position = geometry.getAttribute('position');
  const paint = geometry.getAttribute('aRoadPaint');
  const uv = geometry.getAttribute('aRoadUV');
  const points: StripPoint[] = [];
  for (let index = 0; index < position.count; index += 2) {
    if ((paint.getX(index) === 0) !== tracks) continue;
    points.push({
      x: (position.getX(index) + position.getX(index + 1)) / 2,
      y: (position.getY(index) + position.getY(index + 1)) / 2,
      z: (position.getZ(index) + position.getZ(index + 1)) / 2,
      strength: uv.getZ(index),
    });
  }
  return points;
}

const main: WorldRoad = { id: 'main', kind: 'secondary', width: 8.4, points: [{ x: 0, z: 0 }, { x: 240, z: 0 }] };

describe('road markings', () => {
  it('gives a two-way main road a dashed centre line and nothing along its kerbs', () => {
    const { ground: paint, raised } = plan([ground(main)]);
    expect(raised).toBeNull();
    const points = linePoints(paint);
    expect(points.length).toBeGreaterThan(20);
    for (const point of points) {
      expect(Math.abs(point.z)).toBeLessThan(2.5);
      expect(point.y).toBeGreaterThan(SURFACE);
      expect(point.y).toBeLessThan(SURFACE + 0.02);
    }
    // 3m dashes every 12m: none of the line in the nine metres between two.
    for (const point of points) expect(((point.x % 12) + 12) % 12).toBeLessThanOrEqual(3 + 1e-6);
    // The strip is wider than the line, which the shader paints within it.
    const position = paint!.getAttribute('position');
    const uv = paint!.getAttribute('aRoadUV');
    const last = position.count - 1;
    expect(Math.abs(position.getZ(last) - position.getZ(last - 1))).toBeGreaterThan(2 * uv.getX(last) + 0.3);
    expect(uv.getX(last)).toBeCloseTo(0.06, 6);
  });

  it('leaves a zebra crossing free of every line, a divided road\'s middle one included', () => {
    const east: WorldRoad = { ...main, id: 'east', oneway: 1 };
    const west: WorldRoad = { ...main, id: 'west', oneway: 1, points: [{ x: 240, z: 7 }, { x: 0, z: 7 }] };
    const at = (road: WorldRoad, x: number, z: number): CrossingPlace => ({ road, x, z, dirX: 1, dirZ: 0 });
    const free = (points: StripPoint[], x: number) => points.filter((point) => Math.abs(point.x - x) < 1.7);
    // 121 lies in a dash; the crossing cuts it and leaves the rest of the line alone.
    const single = [linePoints(plan([ground(main)]).ground), linePoints(plan([ground(main)], [at(main, 121, 0)]).ground)];
    expect(free(single[0], 121).length).toBeGreaterThan(0);
    expect(free(single[1], 121)).toHaveLength(0);
    expect(single[1].filter(({ x }) => x < 110)).toEqual(single[0].filter(({ x }) => x < 110));
    const divided = linePoints(plan([ground(east), ground(west)], [at(east, 121, 0), at(west, 121, 7)]).ground);
    expect(free(divided, 121)).toHaveLength(0);
    // The double line runs up to the crossing and on from it.
    const middle = divided.filter(({ z }) => Math.abs(z - 3.5) < 0.5).map(({ x }) => x);
    expect(Math.max(...middle.filter((x) => x < 121))).toBeCloseTo(119.2, 5);
    expect(Math.min(...middle.filter((x) => x > 121))).toBeCloseTo(122.8, 5);
  });

  it('gives a motorway carriageway its lane dividers and a solid line in from each edge', () => {
    const motorway: WorldRoad = { id: 'e4', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 0, z: 0 }, { x: 240, z: 0 }] };
    const points = linePoints(plan([ground(motorway)]).ground);
    const offsets = new Set(points.map((point) => Math.round(point.z * 100) / 100));
    // Three lanes: two dividers, and an edge line 35cm in from each kerb. No centre line.
    expect([...offsets].sort((a, b) => a - b)).toEqual([-5.45, -1.93, 1.93, 5.45]);
    // The edge lines are solid from end to end; the dividers are dashes.
    const along = (z: number) => points.filter((point) => Math.abs(point.z - z) < 0.01).map((point) => point.x);
    expect(Math.min(...along(5.45))).toBeLessThan(1);
    expect(Math.max(...along(5.45))).toBeGreaterThan(239);
    expect(along(1.93).every((x) => ((x % 12) + 12) % 12 <= 3 + 1e-6)).toBe(true);
  });

  it('paints no line where another carriageway covers it', () => {
    // A street crossing the main road: it has no lines of its own, and the main road's
    // centre line stops for it.
    const street: WorldRoad = { id: 'street', kind: 'residential', width: 7, points: [{ x: 120, z: -60 }, { x: 120, z: 60 }] };
    const points = linePoints(plan([ground(main), ground(street)]).ground);
    expect(points.length).toBeGreaterThan(10);
    for (const point of points) expect(Math.abs(point.x - 120)).toBeGreaterThan(3.2);
    // Far from the crossing it is as it was.
    expect(points.some((point) => point.x < 30)).toBe(true);
    expect(points.some((point) => point.x > 210)).toBe(true);
  });

  /** Main road in two halves meeting at x=120, as the map splits it where a street joins. */
  const halves = [
    { ...main, id: 'west', points: [{ x: 0, z: 0 }, { x: 120, z: 0 }] },
    { ...main, id: 'east', points: [{ x: 120, z: 0 }, { x: 240, z: 0 }] },
  ].map(ground);
  const side = (patch: Partial<WorldRoad> = {}): WorldRoad => ({
    id: 'side', kind: 'minor', width: 6, points: [{ x: 120, z: 0 }, { x: 120, z: 60 }], ...patch,
  });
  const teeth = (ways: MarkingWay[]) => linePoints(plan(ways).ground).filter((point) => Math.abs(point.z) > 0.5);

  it('carries a main road\'s centre line past a street that ends on it', () => {
    const centre = linePoints(plan([...halves, ground(side({ oneway: 1 }))]).ground).map((point) => point.x);
    expect(centre.some((x) => Math.abs(x - 121) < 2)).toBe(true);
    // One that goes on across it stops the line, though the map ends both halves there.
    const across = side({ id: 'across', points: [{ x: 120, z: -60 }, { x: 120, z: 0 }], oneway: 1 });
    const crossed = linePoints(plan([...halves, ground(side({ oneway: 1 })), ground(across)]).ground)
      .filter((point) => Math.abs(point.z) < 0.01);
    for (const point of crossed) expect(Math.abs(point.x - 120)).toBeGreaterThan(2.7);
  });

  it('lengthens the centre line\'s dashes before a junction it stops at', () => {
    const street: WorldRoad = { id: 'street', kind: 'residential', width: 7, points: [{ x: 120, z: -60 }, { x: 120, z: 60 }] };
    const phases = linePoints(plan([ground(main), ground(street)]).ground).map((point) => ({ x: point.x, into: point.x % 12 }));
    expect(phases.some(({ x, into }) => x > 90 && x < 116 && into > 8)).toBe(true);
    for (const { x, into } of phases) if (x < 80) expect(into).toBeLessThanOrEqual(3 + 1e-6);
  });

  it('has a street give way to the main road it ends on, across the lane that arrives', () => {
    const points = teeth([...halves, ground(side())]);
    expect(points.length).toBeGreaterThanOrEqual(4);
    for (const point of points) {
      // Coming down from z=60 a driver on the right is east of the middle.
      expect(point.x).toBeGreaterThan(120);
      expect(point.x).toBeLessThan(123);
      expect(point.z).toBeGreaterThan(4.2 - 0.25);
      expect(point.z).toBeLessThan(7);
    }
  });

  it('has nobody give way who does not arrive, who runs on into the road, or whom lights stop', () => {
    expect(teeth([...halves, ground(side({ oneway: 1 }))])).toEqual([]);
    expect(teeth([...halves, ground(side({ kind: 'service' }))])).toEqual([]);
    // Nor in the gap between a divided road's two sides, on its centre line.
    const otherSide = halves.map(({ road }) => ground({ ...road, id: `${road.id}-back`, points: road.points.map(({ x, z }) => ({ x, z: z + 9.5 })) }));
    expect(teeth([...halves, ...otherSide, ground(side())]).filter((point) => point.z < 6 && point.z > 3)).toEqual([]);
    // Main road's end carried on by a street: no road runs through.
    expect(teeth([halves[0], ground(side())])).toEqual([]);
    expect(teeth([...halves, ground(side({ kind: 'secondary', width: 8.4 }))]).some((point) => point.x > 120.1)).toBe(false);
    const job = planRoadMarkingsJob([...halves, ground(side())], {
      surfaceAt: () => SURFACE,
      stopLines: [{ x: 120, z: 8, dirX: 0, dirZ: -1, acrossStart: 0, acrossEnd: 3 }],
    });
    let step = job.next();
    while (!step.done) step = job.next();
    // The stop line itself, and no teeth nearer the road.
    for (const point of linePoints(step.value.ground)) if (Math.abs(point.z) > 0.5) expect(point.z).toBeCloseTo(8, 6);
  });

  it('gives a tertiary street a centre line and no more', () => {
    const points = linePoints(plan([ground({ ...main, kind: 'tertiary', width: 8.2 })]).ground);
    expect(points.length).toBeGreaterThan(20);
    for (const point of points) expect(Math.abs(point.z)).toBeLessThan(2.5);
  });

  it('stops a slip road\'s edge line where the lane it joins begins, and keeps its outer one', () => {
    const carriageway: WorldRoad = { id: 'carriageway', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 0, z: 0 }, { x: 300, z: 0 }] };
    // Alongside, kerb on kerb, from x = 100; before that it comes in from the side.
    const slip: WorldRoad = {
      id: 'slip', kind: 'motorway', width: 6.5, oneway: 1, ramp: true,
      points: [{ x: 0, z: 40 }, { x: 100, z: 9.05 }, { x: 300, z: 9.05 }],
    };
    const points = linePoints(plan([ground(carriageway), ground(slip)]).ground);
    // Between the two where they lie together the slip's inner edge line stops, and the
    // carriageway's own is dashed, for traffic to cross.
    const between = points.filter((point) => point.x > 130 && point.x < 290 && point.z > 5 && point.z < 6.5);
    expect(between.length).toBeGreaterThan(20);
    for (const point of between) {
      expect(point.z).toBeCloseTo(5.45, 2);
      expect(((point.x % 6) + 6) % 6).toBeLessThanOrEqual(3 + 1e-6);
    }
    // The slip's outer edge line carries on.
    expect(points.some((point) => point.x > 150 && Math.abs(point.z - (9.05 + 3.25 - 0.35)) < 0.02)).toBe(true);
    // And before they meet, the slip has both.
    expect(points.some((point) => point.x < 60 && point.z > 20)).toBe(true);
  });

  it('carries the main road\'s lane lines through where a slip road leaves it', () => {
    const carriageway: WorldRoad = { id: 'carriageway', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 0, z: 0 }, { x: 300, z: 0 }] };
    // From the same node, one in ten off it: over the carriageway's right lanes for 90 m.
    const slip: WorldRoad = { id: 'slip', kind: 'motorway', width: 6.5, oneway: 1, points: [{ x: 0, z: 0 }, { x: 250, z: 25 }] };
    for (const ways of [[carriageway, slip], [slip, carriageway]]) {
      const points = linePoints(plan(ways.map(ground)).ground);
      for (const divider of [-1.93, 1.93]) {
        for (let from = 12; from < 280; from += 12) {
          expect(points.some((point) => Math.abs(point.z - divider) < 0.02 && point.x >= from && point.x <= from + 3.01)).toBe(true);
        }
      }
    }
    // A road going the other way over it is no merge.
    const against = linePoints(plan([ground(carriageway), ground({ ...slip, oneway: -1 })]).ground);
    expect(against.some((point) => Math.abs(point.z - 1.93) < 0.02 && point.x > 14 && point.x < 28)).toBe(false);
  });

  it('paints a way on its own heights there, and is not covered by a road it crosses over', () => {
    const deck: MarkingWay = {
      road: { id: 'deck', kind: 'secondary', width: 8.4, structure: 'bridge', points: [{ x: 120, z: -60 }, { x: 120, z: 60 }] },
      profile: { liftAt: () => 6, heightAt: () => 6.05 },
    };
    const { ground: below, raised } = plan([ground(main), deck]);
    // The road underneath keeps its centre line under the bridge.
    expect(linePoints(below).some((point) => Math.abs(point.x - 120) < 3)).toBe(true);
    const over = linePoints(raised);
    expect(over.length).toBeGreaterThan(4);
    for (const point of over) expect(point.y).toBeGreaterThan(6.05);
    expect(over.some((point) => Math.abs(point.z) < 3)).toBe(true);
  });

  it('paints no line on a street, and nothing on a path or a tunnel', () => {
    const street: WorldRoad = { id: 'street', kind: 'residential', width: 7, points: [{ x: 0, z: 0 }, { x: 100, z: 0 }] };
    expect(linePoints(plan([ground(street)]).ground)).toEqual([]);
    expect(plan([ground({ ...street, kind: 'footway' })])).toEqual({ ground: null, raised: null, tunnel: null, edges: null, raisedEdges: null });
    expect(plan([])).toEqual({ ground: null, raised: null, tunnel: null, edges: null, raisedEdges: null });
    expect(takesMarkings(street)).toBe(true);
    expect(takesMarkings({ ...street, kind: 'footway' })).toBe(false);
    expect(takesMarkings({ ...main, structure: 'tunnel' })).toBe(false);
    expect(takesMarkings({ ...main, points: [{ x: 0, z: 0 }] })).toBe(false);
  });

  it('paints a double line down the middle of a divided road whose two carriageways overlap', () => {
    // Centrelines 9 m apart, each 11.6 m wide: they overlap by 2.6 m, and their inner edge
    // lines are each covered by the other.
    const east: WorldRoad = { id: 'east', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 0, z: -4.5 }, { x: 200, z: -4.5 }] };
    const west: WorldRoad = { id: 'west', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 200, z: 4.5 }, { x: 0, z: 4.5 }] };
    const near = (points: Array<{ z: number }>, z: number) => points.filter((point) => Math.abs(point.z - z) < 0.01);
    const divided = linePoints(plan([ground(east), ground(west)]).ground);
    expect(near(divided, -0.12).length).toBeGreaterThan(20);
    expect(near(divided, 0.12).length).toBeGreaterThan(20);
    // Once, not from each carriageway.
    expect(near(divided, -0.12).length).toBe(near(divided, 0.12).length);
    const once = near(divided, -0.12).length;
    expect(near(linePoints(plan([ground(west), ground(east)]).ground), -0.12).length).toBe(once);
    // Unequal widths: the line is where the two meet, nearer the narrower one's centreline.
    const narrow: WorldRoad = { ...west, width: 7.6, points: [{ x: 200, z: 4 }, { x: 0, z: 4 }] };
    const offset = linePoints(plan([ground(east), ground(narrow)]).ground);
    const split = -4.5 + 8.5 * (5.8 / (5.8 + 3.8));
    expect(near(offset, split - 0.12).length).toBeGreaterThan(20);
    // Two carriageways the same way, or with a verge between them, have none.
    const same: WorldRoad = { ...west, points: [{ x: 0, z: 4.5 }, { x: 200, z: 4.5 }] };
    expect(near(linePoints(plan([ground(east), ground(same)]).ground), -0.12)).toHaveLength(0);
    const apart: WorldRoad = { ...west, points: [{ x: 200, z: 20 }, { x: 0, z: 20 }] };
    const verge = linePoints(plan([ground(east), ground(apart)]).ground);
    expect(verge.filter((point) => point.z > 3 && point.z < 12)).toHaveLength(0);
  });

  it('gives two carriageways a hand apart their edge lines or the double line, never both', () => {
    const inner = (gap: number) => {
      const z = 5.8 + gap / 2;
      const east: WorldRoad = { id: 'east', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 0, z: -z }, { x: 200, z: -z }] };
      const west: WorldRoad = { id: 'west', kind: 'motorway', width: 11.6, oneway: 1, points: [{ x: 200, z }, { x: 0, z }] };
      const points = linePoints(plan([ground(east), ground(west)]).ground).filter((point) => Math.abs(point.z) < 2);
      return [...new Set(points.map((point) => Math.round(point.z * 100) / 100))].sort((a, b) => a - b);
    };
    expect(inner(0.2)).toEqual([-0.12, 0.12]);
    // Each 35 cm in from its kerb.
    expect(inner(0.8)).toEqual([-0.75, 0.75]);
  });

  it('carries the double line of a divided road round the outside of a bend', () => {
    const at = (x: number, z: number) => ({ x, z });
    // The two bend 45 degrees, each on its own side of the line x = 0, z = 0 and on from there.
    const east: WorldRoad = { id: 'east', kind: 'motorway', width: 11.6, oneway: 1, points: [at(-100, -4.5), at(1.86, -4.5), at(76.86, 70.5)] };
    const west: WorldRoad = { id: 'west', kind: 'motorway', width: 11.6, oneway: 1, points: [at(73.14, 79.5), at(-1.86, 4.5), at(-100, 4.5)] };
    // Painted from the first of the pair, here the one on the outside.
    const along = linePoints(plan([ground(east), ground(west)]).ground)
      .filter(({ x, z }) => Math.abs(x) < 30 && (x < 0 ? Math.abs(z) < 0.6 : Math.abs(z - x) < 0.6))
      .map(({ x }) => (x < 0 ? x : x * Math.SQRT2)).sort((p, q) => p - q);
    expect(along.length).toBeGreaterThan(40);
    expect(Math.max(...along.slice(1).map((place, index) => place - along[index]))).toBeLessThan(2.5);
  });

  it('paints a drawn tunnel apart from the other raised ways, to be lit by its tube', () => {
    const tube: WorldRoad = { ...main, id: 'tube', structure: 'tunnel' };
    const deck: WorldRoad = { ...main, id: 'deck', structure: 'bridge', points: [{ x: 0, z: 40 }, { x: 240, z: 40 }] };
    const own = { liftAt: () => 0, heightAt: () => -6 };
    const job = planRoadMarkingsJob([{ road: tube, profile: own }, { road: deck, profile: { liftAt: () => 6, heightAt: () => 6 } }], {
      surfaceAt: () => SURFACE,
      drivableTunnels: new Set(['tube']),
    });
    let step = job.next();
    while (!step.done) step = job.next();
    const { ground: onGround, raised, tunnel } = step.value;
    expect(onGround).toBeNull();
    const inTube = linePoints(tunnel);
    expect(inTube.length).toBeGreaterThan(10);
    for (const point of inTube) expect(point.y).toBeLessThan(-5.9);
    for (const point of linePoints(raised)) expect(point.y).toBeGreaterThan(5.9);
  });

  it('paints transverse stop lines upstream of signalised crossings', () => {
    const job = planRoadMarkingsJob([], {
      surfaceAt: () => 0.1,
      stopLines: [{ x: 40, z: 0, dirX: 1, dirZ: 0, acrossStart: 0.15, acrossEnd: 4.0 }],
    });
    let step = job.next();
    while (!step.done) step = job.next();
    const points = linePoints(step.value.ground);
    expect(points.length).toBeGreaterThanOrEqual(3);
    expect(Math.min(...points.map((point) => point.z))).toBeCloseTo(0.15, 2);
    expect(Math.max(...points.map((point) => point.z))).toBeCloseTo(4.0, 2);
    for (const point of points) expect(point.y).toBeGreaterThan(0.1);
  });

  it('wears a pair of wheel tracks in each lane, straight from bend to bend on the ground', () => {
    const tracks = linePoints(plan([ground(main)]).ground, true);
    expect([...new Set(tracks.map((point) => Math.round(point.z * 100) / 100))].sort((a, b) => a - b)).toEqual([-2.1, 2.1]);
    // From one end to the other at full strength: the next way carries them on.
    expect(Math.min(...tracks.map((point) => point.x))).toBe(0);
    expect(Math.max(...tracks.map((point) => point.x))).toBe(240);
    for (const point of tracks) expect(point.strength).toBe(1);
    expect(tracks.length).toBeLessThan(30);
  });

  it('fades the wheel tracks out before a road that crosses', () => {
    const street: WorldRoad = { id: 'cross', kind: 'secondary', width: 8.4, points: [{ x: 120, z: -60 }, { x: 120, z: 60 }] };
    const tracks = linePoints(plan([ground(main), ground(street)]).ground, true).filter((point) => Math.abs(point.z) < 2.2 && Math.abs(point.x - 120) > 2.2);
    const nearest = Math.min(...tracks.map((point) => Math.abs(point.x - 120)));
    expect(nearest).toBeGreaterThan(3.9);
    for (const point of tracks) {
      const away = Math.abs(point.x - 120) - nearest;
      expect(point.strength).toBeCloseTo(Math.min(1, away / 8), 1);
    }
  });

  it('says where cars wait: a lane\'s end before a junction, not where it leaves one', () => {
    const street: WorldRoad = { id: 'cross', kind: 'secondary', width: 8.4, points: [{ x: 120, z: -60 }, { x: 120, z: 60 }] };
    const waitsAt = (roads: WorldRoad[], drivingSide?: 'left' | 'right') => {
      const geometry = plan(roads.map(ground), [], drivingSide).ground!;
      const [position, paint, uv] = ['position', 'aRoadPaint', 'aRoadUV'].map((name) => geometry.getAttribute(name));
      // The south lane (z over 0) short of the junction, where traffic eastward keeps right, and past it.
      const lane = { before: 0, after: 0 };
      for (let index = 0; index < position.count; index += 2) {
        const [x, z] = [(position.getX(index) + position.getX(index + 1)) / 2, (position.getZ(index) + position.getZ(index + 1)) / 2];
        if (paint.getX(index) !== 0 || Math.abs(z - 2.1) > 0.1 || Math.abs(x - 120) < 4) continue;
        const side = x < 120 ? 'before' : 'after';
        lane[side] = Math.max(lane[side], uv.getX(index));
      }
      return lane;
    };
    expect(waitsAt([main, street])).toEqual({ before: 1, after: 0 });
    expect(waitsAt([main, street], 'left')).toEqual({ before: 0, after: 1 });
    // Whichever way the map drew it.
    expect(waitsAt([{ ...main, points: [...main.points].reverse() }, street])).toEqual({ before: 1, after: 0 });
    expect(waitsAt([{ ...main, oneway: 1 }, street]).before).toBe(1);
    // And nowhere on a road without one.
    expect(waitsAt([main])).toEqual({ before: 0, after: 0 });
  });

  it('wears a narrow street down its middle, and setts and paths not at all', () => {
    const at = (kind: string, width: number, oneWay = false, surface?: string) => roadLaneCentres({ kind, width, oneway: oneWay ? 1 : 0, surface });
    expect(at('minor', 4.5)).toEqual([0]);
    expect(at('minor', 6.5)).toEqual([-1.625, 1.625]);
    expect(at('minor', 6.5, true)).toEqual([0]);
    expect(at('motorway', 11.25, true)).toEqual([-3.75, 0, 3.75]);
    expect(at('path', 3)).toEqual([]);
    expect(at('minor', 6.5, false, 'gravel')).toEqual([]);
    expect(at('minor', 6.5, false, 'sett')).toEqual([]);
  });
});
