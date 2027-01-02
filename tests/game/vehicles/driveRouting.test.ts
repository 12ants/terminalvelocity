import { describe, expect, it } from 'vitest';
import { buildRoadGraph, findRoute, pathLength } from '@/game/vehicles/busRouting';
import { findDriveRoute } from '@/game/vehicles/driveRouting';
import { CAR_LINE, layDriveLine } from '@/game/vehicles/busDriveLine';
import type { LocalPoint, WorldRoad } from '@/world/types';

function road(id: string, points: Array<[number, number]>, extra: Partial<WorldRoad> = {}): WorldRoad {
  return { id, kind: 'minor', width: 6, points: points.map(([x, z]) => ({ x, z })), ...extra };
}
const at = (x: number, z: number): LocalPoint => ({ x, z });
/** (sin h, cos h): facing +x, and facing -x. */
const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

function drive(roads: WorldRoad[], from: LocalPoint, to: LocalPoint, heading: number | null = null) {
  return findDriveRoute(buildRoadGraph(roads), from, to, 'right', heading)?.path ?? null;
}

describe('findDriveRoute', () => {
  it('starts and ends part way along a street, not at its nearest point on the map', () => {
    const path = drive([road('a', [[0, 0], [400, 0]])], at(150, 3), at(260, -4))!;
    expect(path[0]).toEqual({ x: 150, z: 0 });
    expect(path[path.length - 1]).toEqual({ x: 260, z: 0 });
    expect(pathLength(path)).toBeCloseTo(110, 5);
  });

  /** A block 100 by 60, whose south side the car stands on. */
  const block = [
    road('south', [[0, 0], [100, 0]]), road('east', [[100, 0], [100, 60]]),
    road('north', [[100, 60], [0, 60]]), road('west', [[0, 60], [0, 0]]),
  ];

  it('sets off the way the car points when that is not much further', () => {
    expect(drive(block, at(45, 0), at(50, 60), EAST)![1]).toEqual({ x: 100, z: 0 });
    expect(drive(block, at(55, 0), at(50, 60), WEST)![1]).toEqual({ x: 0, z: 0 });
  });

  it('turns round where going on would be a long way', () => {
    const long = [road('a', [[0, 0], [2000, 0]])];
    expect(drive(long, at(1000, 0), at(500, 0), EAST)!.map(({ x }) => x)).toEqual([1000, 500]);
  });

  it('goes round the block rather than against a one-way street', () => {
    const roads = [road('direct', [[100, 0], [0, 0]], { oneway: 1 }), ...block.slice(1)];
    const path = drive(roads, at(0, 20), at(100, 20))!;
    expect(path).toContainEqual({ x: 100, z: 60 });
    expect(path).not.toContainEqual({ x: 100, z: 0 });
  });

  it('takes a way with fewer turns over a staircase as long', () => {
    const roads: WorldRoad[] = [];
    for (let line = 0; line <= 4; line += 1) {
      const across = [0, 1, 2, 3, 4].map((step): [number, number] => [step * 100, line * 100]);
      roads.push(road(`x${line}`, across), road(`z${line}`, across.map(([x, z]) => [z, x])));
    }
    const path = drive(roads, at(0, 0), at(400, 400))!;
    const turns = path.slice(1, -1).filter((point, index) => (
      Math.abs((point.x - path[index].x) * (path[index + 2].z - point.z) - (point.z - path[index].z) * (path[index + 2].x - point.x)) > 1));
    expect(turns).toHaveLength(1);
  });

  it('keeps out of yards and bus lanes where a street goes nearly as short a way', () => {
    for (const kind of ['service', 'busway']) {
      const roads = [
        road('yard', [[0, 0], [300, 0]], { kind }),
        road('round', [[0, 0], [0, 40], [300, 40], [300, 0]], { kind: 'tertiary' }),
        road('in', [[-100, 0], [0, 0]]), road('out', [[300, 0], [400, 0]]),
      ];
      expect(drive(roads, at(-50, 0), at(350, 0))).toContainEqual({ x: 0, z: 40 });
    }
  });

  it('leaves from the nearest street that leads anywhere when its own is an island', () => {
    const roads = [road('yard', [[0, 30], [40, 30]]), road('main', [[0, 0], [200, 0], [400, 0], [600, 0]])];
    expect(drive(roads, at(20, 31), at(500, 0))![0]).toEqual({ x: 20, z: 0 });
  });

  it('answers null with no street in reach', () => {
    expect(drive([], at(0, 0), at(100, 0))).toBeNull();
    expect(drive([road('a', [[0, 0], [100, 0]])], at(0, 900), at(100, 0))).toBeNull();
  });
});

describe('what the road graph joins', () => {
  it('joins a side street to the middle of the street it ends on', () => {
    const graph = buildRoadGraph([road('main', [[0, 0], [400, 0]]), road('side', [[200, -100], [200.2, -0.2]])]);
    expect(findRoute(graph, at(200, -100), at(0, 0))).not.toBeNull();
  });

  it('does not join a bridge to the street under it, nor a side street ending there', () => {
    const over = road('over', [[-100, 0], [0, 0], [100, 0]], { structure: 'bridge', layer: 1 });
    expect(findRoute(buildRoadGraph([over, road('under', [[0, -100], [0.5, 0.5], [0, 100]])]), at(-100, 0), at(0, 100))).toBeNull();
    expect(findRoute(buildRoadGraph([over, road('under', [[50, -100], [50, 0.1]])]), at(-100, 0), at(50, -100))).toBeNull();
  });
});

describe('the line a car drives', () => {
  const straight: Array<[number, number]> = [[0, 0], [0, 200]];
  const middle = (one: WorldRoad, side: 'right' | 'left') => {
    const line = layDriveLine(one.points, [one], side, CAR_LINE);
    return line[Math.round(line.length / 2)].x;
  };

  it('is the middle of its lane, on the side traffic keeps to', () => {
    expect(middle(road('a', straight), 'right')).toBeCloseTo(-1.5, 1);
    expect(middle(road('a', straight), 'left')).toBeCloseTo(1.5, 1);
  });

  it('is the middle of a street with one lane', () => {
    expect(middle(road('a', straight, { width: 4.5 }), 'right')).toBeCloseTo(0, 1);
    expect(middle(road('a', straight, { width: 4, oneway: 1 }), 'right')).toBeCloseTo(0, 1);
  });
});
