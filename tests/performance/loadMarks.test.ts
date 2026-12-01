import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOAD_MARK_PREFIX, LOAD_MEASURE, markLoadStage } from '@/performance/loadMarks';

afterEach(() => {
  performance.clearMarks();
  performance.clearMeasures();
  vi.restoreAllMocks();
});

describe('load marks', () => {
  it('marks each stage and measures the load once the world is built', () => {
    markLoadStage('start');
    markLoadStage('data');
    markLoadStage('built');

    expect(performance.getEntriesByType('mark').map((entry) => entry.name)).toEqual([
      `${LOAD_MARK_PREFIX}start`, `${LOAD_MARK_PREFIX}data`, `${LOAD_MARK_PREFIX}built`,
    ]);
    expect(performance.getEntriesByName(LOAD_MEASURE, 'measure')).toHaveLength(1);
  });

  it('never throws, even when the timeline refuses a measure', () => {
    // `built` with no `start` before it: performance.measure throws a SyntaxError.
    expect(() => markLoadStage('built')).not.toThrow();
  });

  it('never throws without a Performance API', () => {
    vi.spyOn(performance, 'mark').mockImplementation(() => { throw new TypeError('no timeline'); });
    expect(() => markLoadStage('start')).not.toThrow();
  });
});
