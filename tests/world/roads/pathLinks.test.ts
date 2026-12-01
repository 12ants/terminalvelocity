import { describe, expect, it } from 'vitest';

import { LINK_REACH, linkPathEndsJob } from '@/world/roads/pathLinks';
import type { WorldRoad } from '@/world/types';

function run<T>(job: Generator<void, T, void>): T {
  for (;;) {
    const next = job.next();
    if (next.done) return next.value;
  }
}

const way = (id: string, kind: string, width: number, points: Array<[number, number]>): WorldRoad => ({
  id, kind, width, points: points.map(([x, z]) => ({ x, z })),
});

/** An 8m street along z = 0, its north kerb at z = 4. */
const street = way('street', 'minor', 8, [[-50, 0], [50, 0]]);
const open: (x: number, z: number) => boolean = () => true;
const link = (roads: WorldRoad[], isOpen = open) => run(linkPathEndsJob(roads, isOpen));
const end = (road: WorldRoad) => road.points[road.points.length - 1];

describe('linkPathEndsJob', () => {
  it('carries a path that stops short of a street on into it, past its kerb', () => {
    const path = way('p', 'footway', 2, [[0, 20], [0, 8]]);
    const [, linked] = link([street, path]);
    expect(linked.points).toHaveLength(3);
    // Past the kerb at z = 4, under the street.
    expect(end(linked).z).toBeLessThan(4);
    expect(end(linked).z).toBeGreaterThan(2.5);
    expect(end(linked).x).toBeCloseTo(0, 6);
  });

  it('carries the start of a path on as well as its end', () => {
    const path = way('p', 'footway', 2, [[0, 8], [0, 20]]);
    const [, linked] = link([street, path]);
    expect(linked.points[0].z).toBeLessThan(4);
  });

  it('leaves the street, every other road, and a path already meeting something as they are', () => {
    const meets = way('p', 'footway', 2, [[0, 20], [0, 8]]);
    const other = way('q', 'footway', 2, [[0, 8], [10, 8]]);
    const roads = [street, meets, other];
    const linked = link(roads);
    expect(linked[0]).toBe(street);
    expect(linked[1].points).toHaveLength(2);
  });

  it('carries a path into a footway beside the street rather than past it', () => {
    const sidewalk = way('s', 'footway', 2, [[-50, 6], [50, 6]]);
    const path = way('p', 'footway', 2, [[0, 20], [0, 10]]);
    const [, , linked] = link([street, sidewalk, path]);
    // Into the footway (its strip is z = 5-7), not on to the street.
    expect(end(linked).z).toBeGreaterThan(5);
    expect(end(linked).z).toBeLessThan(7);
  });

  it('does not reach further than LINK_REACH, nor along a street, nor through a building', () => {
    const far = way('far', 'footway', 2, [[0, 30], [0, 4 + LINK_REACH + 1.5]]);
    expect(link([street, far])[1].points).toHaveLength(2);
    const alongside = way('along', 'footway', 2, [[-20, 6], [-3, 5.2]]);
    expect(link([street, alongside])[1].points).toHaveLength(2);
    const walled = way('walled', 'footway', 2, [[0, 20], [0, 8]]);
    expect(link([street, walled], (_x, z) => !(z > 5 && z < 7))[1].points).toHaveLength(2);
  });
});
