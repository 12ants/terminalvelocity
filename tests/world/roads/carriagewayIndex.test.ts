import { describe, expect, it } from 'vitest';

import {
  buildCarriagewayIndex,
  buildCarriagewayIndexJob,
  CARRIAGEWAY_QUERY_REACH,
} from '@/world/roads/carriagewayIndex';
import type { LocalPoint, WorldBuilding, WorldRoad } from '@/world/types';

const house: WorldBuilding = {
  id: 'house',
  height: 10,
  properties: { building: 'house' },
  rings: [[{ x: 0, z: 0 }, { x: 12, z: 0 }, { x: 12, z: 8 }, { x: 0, z: 8 }]],
};

/** A street along the house's z = 0 wall, its centreline `offset` metres out. */
const street = (offset: number, extra: Partial<WorldRoad> = {}): WorldRoad => ({
  id: `street:${offset}`,
  kind: 'residential',
  width: 8,
  points: [{ x: -30, z: -offset }, { x: 0, z: -offset }, { x: 42, z: -offset }],
  ...extra,
});

/** A stoop's plan against the z = 0 wall: 2m wide, `depth` out from it. */
const stoop = (depth: number): LocalPoint[] => [
  { x: 5, z: 0 }, { x: 7, z: 0 }, { x: 7, z: -depth }, { x: 5, z: -depth },
];

describe('carriageway index', () => {
  it('reaches a shape inside a carriageway\'s half-width, and not one short of it', () => {
    // The kerb is 1m off the wall: a 1.35m stoop stands in the road, a 0.65m step doesn't.
    const index = buildCarriagewayIndex([street(5)], [house]);
    expect(index.reaches(stoop(1.35))).toBe(true);
    expect(index.reaches(stoop(0.65))).toBe(false);
    // A margin keeps a shape that far back from the kerb.
    expect(index.reaches(stoop(0.65), 0.4)).toBe(true);
  });

  it('meets a way that crosses the shape between two far-apart points', () => {
    // One straight segment from well off one end of the house to well off the other,
    // with neither end anywhere near the stoop.
    const road: WorldRoad = { id: 'long', kind: 'primary', width: 10, points: [{ x: -400, z: -3 }, { x: 400, z: -3 }] };
    expect(buildCarriagewayIndex([road], [house]).reaches(stoop(0.65))).toBe(true);
  });

  it('counts the carriageways the bus drives at street level, and nothing else', () => {
    const reaches = (road: WorldRoad) => buildCarriagewayIndex([road], [house]).reaches(stoop(1.35));
    expect(reaches(street(5, { kind: 'service', width: 8 }))).toBe(true);
    expect(reaches(street(5, { structure: 'ford' }))).toBe(true);
    // A footway is the pavement a step belongs on.
    expect(reaches(street(5, { kind: 'footway' }))).toBe(false);
    expect(reaches(street(5, { kind: 'pedestrian' }))).toBe(false);
    // A bridge passes over the street and a tunnel under it.
    expect(reaches(street(5, { structure: 'bridge' }))).toBe(false);
    expect(reaches(street(5, { structure: 'tunnel' }))).toBe(false);
    expect(reaches(street(5, { kind: 'rail' }))).toBe(false);
  });

  it('files only the carriageways within reach of a building', () => {
    const far = 200;
    const road: WorldRoad = { id: 'far', kind: 'residential', width: 8, points: [{ x: far - 30, z: far }, { x: far + 30, z: far }] };
    const index = buildCarriagewayIndex([road], [house]);
    const onIt: LocalPoint[] = [{ x: far, z: far }, { x: far + 1, z: far }, { x: far + 1, z: far + 1 }, { x: far, z: far + 1 }];
    // Out of contract, and answered as a miss rather than by walking every road.
    expect(index.reaches(onIt)).toBe(false);
    // The deepest query the contract allows, out from the wall, still finds a road there.
    const reach = buildCarriagewayIndex([street(CARRIAGEWAY_QUERY_REACH + 3.5)], [house]);
    expect(reach.reaches(stoop(CARRIAGEWAY_QUERY_REACH))).toBe(true);
  });

  it('answers nothing with no roads or no buildings', () => {
    expect(buildCarriagewayIndex([], [house]).reaches(stoop(1.35))).toBe(false);
    expect(buildCarriagewayIndex([street(5)], []).reaches(stoop(1.35))).toBe(false);
  });

  it('builds in slices that give the same answers as one pass', () => {
    // A street grid with houses along it, at the counts a snapshot holds.
    const roads: WorldRoad[] = [];
    const buildings: WorldBuilding[] = [];
    for (let index = 0; index < 4_000; index += 1) {
      const row = Math.floor(index / 64) * 50;
      const column = (index % 64) * 50;
      roads.push({ id: `r${index}`, kind: index % 3 ? 'residential' : 'footway', width: 8, points: [{ x: column, z: row }, { x: column + 50, z: row }] });
      if (index % 2) {
        buildings.push({ ...house, id: `b${index}`, rings: [house.rings[0].map(({ x, z }) => ({ x: x + column + 20, z: z + row + 5 }))] });
      }
    }
    const job = buildCarriagewayIndexJob(roads, buildings);
    let slices = 0;
    let step = job.next();
    while (!step.done) {
      slices += 1;
      step = job.next();
    }
    expect(slices).toBeGreaterThan(3);
    const whole = buildCarriagewayIndex(roads, buildings);
    for (const building of buildings.slice(0, 200)) {
      const [{ x, z }] = building.rings[0];
      const shape: LocalPoint[] = [{ x, z }, { x: x + 2, z }, { x: x + 2, z: z - 1.35 }, { x, z: z - 1.35 }];
      expect(step.value.reaches(shape)).toBe(whole.reaches(shape));
    }
  });
});
