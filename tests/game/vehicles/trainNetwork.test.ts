import { describe, expect, it } from 'vitest';

import { buildTrainRuns, pointAt, runPieceAt, type TrainRun } from '@/game/vehicles/trainNetwork';
import type { WorldRailway } from '@/world/types';

const line = (id: string, points: Array<[number, number]>, patch: Partial<WorldRailway> = {}): WorldRailway => ({
  id, kind: 'rail', points: points.map(([x, z]) => ({ x, z })), ...patch,
});

/** The run's travel direction as a unit vector, from its first point to its last. */
const heading = (run: TrainRun) => {
  const a = run.points[0];
  const b = run.points[run.points.length - 1];
  const length = Math.hypot(b.x - a.x, b.z - a.z);
  return { x: (b.x - a.x) / length, z: (b.z - a.z) / length };
};

describe('buildTrainRuns', () => {
  it('joins a line cut at tile edges back into one run', () => {
    // The world's rails are cut where a tile ends; the two pieces meet within a metre.
    const runs = buildTrainRuns([line('a', [[0, 0], [0, 100]]), line('b', [[0, 100.4], [0, 250]])]);
    expect(runs).toHaveLength(1);
    expect(runs[0].length).toBeCloseTo(250, 0);
    expect(runs[0].pieces.map((piece) => piece.railId).sort()).toEqual(['a', 'b']);
  });

  it('joins a piece mapped the other way round', () => {
    const runs = buildTrainRuns([line('a', [[0, 0], [0, 100]]), line('b', [[0, 250], [0, 100]])]);
    expect(runs).toHaveLength(1);
    expect(runs[0].length).toBeCloseTo(250, 0);
    const b = runs[0].pieces.find((piece) => piece.railId === 'b')!;
    const a = runs[0].pieces.find((piece) => piece.railId === 'a')!;
    // Whichever way the run goes, the two pieces go the same way along it.
    expect(b.reversed).not.toBe(a.reversed);
  });

  it('carries a run on along the straightest way at a switch, and starts the branch as its own', () => {
    const runs = buildTrainRuns([
      line('main-1', [[0, 0], [0, 100]]),
      line('branch', [[0, 100], [30, 190]]),
      line('main-2', [[0, 100], [0, 200]]),
    ]);
    expect(runs).toHaveLength(2);
    const main = runs.find((run) => run.pieces.length === 2)!;
    expect(main.pieces.map((piece) => piece.railId).sort()).toEqual(['main-1', 'main-2']);
    expect(runs.find((run) => run.pieces.length === 1)!.pieces[0].railId).toBe('branch');
  });

  it('runs trains on lines only: no yard, siding, funicular or preserved line', () => {
    const runs = buildTrainRuns([
      line('main', [[0, 0], [0, 100]]),
      line('yard', [[10, 0], [10, 100]], { service: 'yard' }),
      line('siding', [[20, 0], [20, 100]], { service: 'siding' }),
      line('funicular', [[30, 0], [30, 100]], { kind: 'funicular' }),
      line('museum', [[40, 0], [40, 100]], { kind: 'preserved' }),
      line('tram', [[50, 0], [50, 100]], { kind: 'tram' }),
      line('metro', [[60, 0], [60, 100]], { kind: 'subway' }),
      line('saltsjobanan', [[70, 0], [70, 100]], { kind: 'light_rail' }),
      line('roslagsbanan', [[80, 0], [80, 100]], { kind: 'narrow_gauge' }),
    ]);
    expect(runs.map((run) => run.pieces[0].railId).sort()).toEqual(['main', 'metro', 'roslagsbanan', 'saltsjobanan', 'tram']);
  });

  it('bridges a short service-tagged link between two running tracks of the same kind', () => {
    const runs = buildTrainRuns([
      line('main-a', [[0, 0], [0, 100]]),
      line('crossover', [[0, 100], [0, 140]], { service: 'crossover' }),
      line('main-b', [[0, 140], [0, 260]]),
      line('dangling-spur', [[0, 260], [10, 310]], { service: 'spur' }),
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0].length).toBeCloseTo(260, 0);
    expect(runs[0].pieces.map((piece) => piece.railId).sort()).toEqual(['crossover', 'main-a', 'main-b']);
  });

  it('does not join two kinds of line where they meet', () => {
    const runs = buildTrainRuns([line('rail', [[0, 0], [0, 100]]), line('tram', [[0, 100], [0, 200]], { kind: 'tram' })]);
    expect(runs).toHaveLength(2);
  });

  it('keeps left on a double-tracked main line, and right on the tunnelbana', () => {
    // Facing +z, +x is on the left (the runtime's forward = (sin h, cos h)). Both tracks
    // mapped the same way round, south to north (+z).
    const double = (kind: string) => buildTrainRuns([
      line('west', [[0, 0], [0, 400]], { kind }),
      line('east', [[4.5, 0], [4.5, 400]], { kind }),
    ]);
    const main = double('rail');
    expect(heading(main.find((run) => run.id === 'east')!).z).toBeGreaterThan(0.99);
    expect(heading(main.find((run) => run.id === 'west')!).z).toBeLessThan(-0.99);
    const metro = double('subway');
    expect(heading(metro.find((run) => run.id === 'west')!).z).toBeGreaterThan(0.99);
    expect(heading(metro.find((run) => run.id === 'east')!).z).toBeLessThan(-0.99);
    // Mapped the other way round, the tracks still run the same ways.
    const flipped = buildTrainRuns([line('west', [[0, 400], [0, 0]]), line('east', [[4.5, 400], [4.5, 0]])]);
    expect(heading(flipped.find((run) => run.id === 'east')!).z).toBeGreaterThan(0.99);
    expect(heading(flipped.find((run) => run.id === 'west')!).z).toBeLessThan(-0.99);
  });

  it('gives a single track the same direction whatever order the lines come in', () => {
    const lines = [line('single', [[0, 0], [0, 300]]), line('other', [[500, 0], [500, 300]])];
    const forward = buildTrainRuns(lines).find((run) => run.id === 'single')!;
    const backward = buildTrainRuns([...lines].reverse()).find((run) => run.id === 'single')!;
    expect(heading(backward)).toEqual(heading(forward));
  });

  it('anchors a run at its point nearest the world origin, and keeps a single track\'s direction when it grows', () => {
    const short = buildTrainRuns([line('m-near', [[0, -500], [0, 500]])])[0];
    // A way with a smaller id joins at the far end: the anchor, and the direction, stay.
    const grown = buildTrainRuns([line('m-near', [[0, -500], [0, 500]]), line('a-far', [[0, 500], [0, 2000]])])[0];
    expect(short.anchor.railId).toBe('m-near');
    expect(grown.anchor.railId).toBe('m-near');
    expect(heading(grown).z).toBeCloseTo(heading(short).z, 6);
    const at = (run: TrainRun) => pointAt(run, run.anchor.along).point;
    expect(Math.abs(at(short).z)).toBeLessThan(1);
    expect(Math.abs(at(grown).z)).toBeLessThan(1);
  });

  it('finds the line under a point along the run, and how far along the line it is', () => {
    const [run] = buildTrainRuns([line('a', [[0, 0], [0, 100]]), line('b', [[0, 250], [0, 100]])]);
    // Whichever way the run goes, 50 m from the z = 0 end is on a, 50 m along it, and
    // 200 m from that end is on b, 50 m from b's own first point.
    const fromSouth = (distance: number) => (run.points[0].z < 1 ? distance : run.length - distance);
    const onA = runPieceAt(run, fromSouth(50));
    expect(onA.piece.railId).toBe('a');
    expect(onA.railAlong).toBeCloseTo(50, 3);
    const onB = runPieceAt(run, fromSouth(200));
    expect(onB.piece.railId).toBe('b');
    expect(onB.railAlong).toBeCloseTo(50, 3);
  });
});
