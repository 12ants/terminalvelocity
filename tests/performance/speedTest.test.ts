import { describe, expect, it } from 'vitest';
import { createSpeedTest, SPEED_TEST_SECONDS, speedTestReport, type SpeedTestDevice } from '@/performance/speedTest';

const DEVICE: SpeedTestDevice = {
  build: '2026-12-23 20:00', graphics: 'Adreno 730', browser: 'Chrome/143', cores: 8, memoryGb: 8,
  screen: { width: 915, height: 412, ratio: 2.625 }, drawn: { width: 480, height: 216 },
  hour: 20.5, place: { lng: 18.0649, lat: 59.3326 }, settings: 'balanced',
};

const harness = () => {
  let clock = 0;
  const test = createSpeedTest(() => clock);
  const spend = (ms: number) => { clock += ms; };
  /** A frame that comes `ms` after the last: 2 ms building, 6 ticks of which 4 physics, 10 drawing. */
  const frame = (ms: number, mode = 'car') => {
    test.beginFrame(ms, { steps: 6, quality: 0.35, mode, speed: 10 });
    test.begin('build'); spend(2); test.end('build');
    test.begin('ticks'); spend(1);
    test.begin('physics'); spend(4); test.end('physics');
    spend(1); test.end('ticks');
    test.beginDraw(); spend(10); test.endDraw(205, 410_000);
  };
  return { test, frame };
};

describe('speed test', () => {
  it('records nothing until it is started, and stops when it is finished', () => {
    const { test, frame } = harness();
    frame(100);
    expect(test.left()).toBeNull();
    expect(test.finish()).toBeNull();
    test.start(null);
    frame(100);
    frame(100);
    expect(test.finish()?.frames).toHaveLength(1);
    frame(100);
    expect(test.finish()).toBeNull();
  });

  it('splits each frame into its parts, and leaves out the time the page was put away', () => {
    const { test, frame } = harness();
    test.start(null);
    for (let index = 0; index < 11; index += 1) frame(100);
    frame(30_000);
    expect(test.left()).toBeCloseTo(SPEED_TEST_SECONDS - 1);
    const result = test.finish()!;
    expect(result.pauses).toBe(1);
    expect(result.frames).toHaveLength(10);
    expect(result.frames[0]).toMatchObject({ ms: 100, game: 8, parts: { build: 2, ticks: 6, physics: 4, draw: 10 }, steps: 6 });
  });

  it('reports the rate, where the time went and whether it slowed down', () => {
    const { test, frame } = harness();
    test.start(null);
    for (let index = 0; index < 300; index += 1) frame(100);
    for (let index = 0; index < 151; index += 1) frame(200, 'foot');
    const report = speedTestReport(test.finish()!, DEVICE);
    expect(report).toContain('First 15 s 10.0 fps, last 15 s 5.0 fps');
    expect(report).toContain('Game: 8.0 / 8.0');
    expect(report).toContain('Handing over the drawing: 10 / 10');
    expect(report).toContain('Other work and waiting: 82 / 182');
    expect(report).toContain('Graphics chip: not told by this browser');
    expect(report).toContain('205 pieces, 410 thousand triangles');
    expect(report).toContain('20:30 in the game');
    expect(report).toMatch(/Time: (car 30 s, foot 30 s|foot 30 s, car 30 s)/);
  });

  it('takes the graphics chip’s own time where the browser tells it', () => {
    const queries: object[] = [];
    let ready = false;
    const gl = {
      QUERY_RESULT_AVAILABLE: 1, QUERY_RESULT: 2,
      getExtension: () => ({ TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }),
      getParameter: () => false,
      createQuery: () => { const query = {}; queries.push(query); return query; },
      beginQuery: () => {}, endQuery: () => {}, deleteQuery: () => {},
      getQueryParameter: (_query: object, what: number) => (what === 1 ? ready : 25_000_000),
    } as unknown as WebGL2RenderingContext;
    const { test, frame } = harness();
    test.start(gl);
    // Slow to answer: never more than a handful asked for at once.
    for (let index = 0; index < 20; index += 1) frame(100);
    expect(queries).toHaveLength(8);
    ready = true;
    frame(100);
    const result = test.finish()!;
    expect(result.gpu).toHaveLength(9);
    expect(speedTestReport(result, DEVICE)).toContain('Graphics chip: 25 / 25');
  });

  it('says so when it has nothing to report', () => {
    const { test } = harness();
    test.start(null);
    expect(speedTestReport(test.finish()!, DEVICE)).toContain('No frames were recorded.');
  });
});
