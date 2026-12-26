/**
 * A minute of play measured on the player's own device, and a report short enough to paste
 * into a message.
 *
 * Speed can only be guessed at elsewhere: a test browser has no phone's processor, graphics
 * chip or heat. So this splits each frame where it can be split: the game's own work, handing
 * the frame over for drawing, the graphics chip where the browser will say (many will not),
 * and what is left, which is the browser's other work and waiting.
 *
 * Costs nothing until it is started: every call on the frame's path returns at once.
 */

/** Long enough to meet the build of a new area, and for a phone to begin to warm up. */
export const SPEED_TEST_SECONDS = 60;
/** A frame longer than this is taken for the page put away, and left out. */
const PAUSE_MS = 2_000;
/** The start and end compared, seconds: slower at the end is a phone slowing itself down. */
const EDGE_SECONDS = 15;
const SLOWEST_SHOWN = 5;
/** Graphics timings waiting for an answer at once; past it a frame goes unmeasured. */
const MAX_GPU_PENDING = 8;
/** Fall in the heap between two frames that is a clean-up and not noise, bytes. */
const CLEANUP_BYTES = 1_000_000;

/** The parts of a frame timed by themselves. `ticks` holds `physics`; both and `build` are
 * part of the game's work. */
export type SpeedTestPart = 'build' | 'ticks' | 'physics' | 'draw';

export interface SpeedTestFrame {
  /** From the frame before to this one. */
  ms: number;
  /** From the frame's start to its draw. */
  game: number;
  parts: Record<SpeedTestPart, number>;
  /** Physics ticks run to catch up with the clock. */
  steps: number;
  calls: number;
  triangles: number;
  quality: number;
  mode: string;
  /** Metres a second. */
  speed: number;
}

export interface SpeedTestDevice {
  build: string;
  graphics: string;
  browser: string;
  cores: number | null;
  memoryGb: number | null;
  /** In CSS pixels, how many device pixels one of them is, and what is drawn. */
  screen: { width: number; height: number; ratio: number };
  drawn: { width: number; height: number };
  hour: number;
  place: { lng: number; lat: number } | null;
  settings: string;
}

interface HeapUse {
  startMb: number;
  peakMb: number;
  cleanUps: number;
}

export interface SpeedTestResult {
  frames: readonly SpeedTestFrame[];
  /** Milliseconds of the graphics chip's own time, a frame each; null where the browser keeps
   * it to itself. */
  gpu: readonly number[] | null;
  heap: HeapUse | null;
  pauses: number;
}

type TimerQueryExtension = { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number };

export interface SpeedTest {
  start(gl: WebGL2RenderingContext | null, seconds?: number): void;
  isRunning(): boolean;
  /** Seconds still to record, 0 once there is enough. Null when not running. */
  left(): number | null;
  /** The start of the frame's work, with how long ago the last one started. */
  beginFrame(ms: number, about: { steps: number; quality: number; mode: string; speed: number }): void;
  begin(part: SpeedTestPart): void;
  end(part: SpeedTestPart): void;
  /** Around the draw, which ends the frame. */
  beginDraw(): void;
  endDraw(calls: number, triangles: number): void;
  finish(): SpeedTestResult | null;
}

const noParts = (): Record<SpeedTestPart, number> => ({ build: 0, ticks: 0, physics: 0, draw: 0 });

function heapBytes(): number | null {
  const { memory } = performance as Performance & { memory?: { usedJSHeapSize: number } };
  return memory ? memory.usedJSHeapSize : null;
}

export function createSpeedTest(now: () => number = () => performance.now()): SpeedTest {
  let running = false;
  let frames: SpeedTestFrame[] = [];
  let recordedMs = 0;
  let lengthSeconds = SPEED_TEST_SECONDS;
  let pauses = 0;
  let current: SpeedTestFrame | null = null;
  let frameStart = 0;
  const partStart = noParts();

  let gl: WebGL2RenderingContext | null = null;
  let timer: TimerQueryExtension | null = null;
  let query: WebGLQuery | null = null;
  let pending: WebGLQuery[] = [];
  let gpu: number[] = [];

  let heap: HeapUse | null = null;
  let lastHeap = 0;

  const readGpu = () => {
    if (!gl || !timer) return;
    // Something else had the chip meanwhile: every timing under way is worthless.
    if (gl.getParameter(timer.GPU_DISJOINT_EXT)) {
      for (const waiting of pending) gl.deleteQuery(waiting);
      pending = [];
      return;
    }
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const done = pending.shift()!;
      gpu.push(gl.getQueryParameter(done, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(done);
    }
  };

  const readHeap = () => {
    if (!heap) return;
    const bytes = heapBytes()!;
    if (bytes < lastHeap - CLEANUP_BYTES) heap.cleanUps += 1;
    lastHeap = bytes;
    heap.peakMb = Math.max(heap.peakMb, bytes / 1e6);
  };

  return {
    start(context, seconds = SPEED_TEST_SECONDS) {
      running = true;
      lengthSeconds = seconds;
      frames = [];
      recordedMs = 0;
      pauses = 0;
      current = null;
      gl = context;
      timer = (context?.getExtension('EXT_disjoint_timer_query_webgl2') ?? null) as TimerQueryExtension | null;
      query = null;
      pending = [];
      gpu = [];
      const bytes = heapBytes();
      heap = bytes === null ? null : { startMb: bytes / 1e6, peakMb: bytes / 1e6, cleanUps: 0 };
      lastHeap = bytes ?? 0;
    },
    isRunning: () => running,
    left: () => (running ? Math.max(0, lengthSeconds - recordedMs / 1000) : null),
    beginFrame(ms, about) {
      if (!running) return;
      frameStart = now();
      // The frame before is as long as it took this one to come.
      if (current) {
        if (ms > PAUSE_MS) pauses += 1;
        else {
          current.ms = ms;
          recordedMs += ms;
          frames.push(current);
        }
      }
      current = { ms: 0, game: 0, parts: noParts(), calls: 0, triangles: 0, ...about };
      readGpu();
      readHeap();
    },
    begin(part) {
      if (running) partStart[part] = now();
    },
    end(part) {
      if (current) current.parts[part] += now() - partStart[part];
    },
    beginDraw() {
      if (!current) return;
      partStart.draw = now();
      current.game = partStart.draw - frameStart;
      if (gl && timer && pending.length < MAX_GPU_PENDING) {
        query = gl.createQuery();
        if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      }
    },
    endDraw(calls, triangles) {
      if (!current) return;
      if (gl && timer && query) {
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        pending.push(query);
        query = null;
      }
      current.parts.draw += now() - partStart.draw;
      current.calls = calls;
      current.triangles = triangles;
    },
    finish() {
      if (!running) return null;
      readGpu();
      if (gl) for (const waiting of pending) gl.deleteQuery(waiting);
      const result: SpeedTestResult = { frames, gpu: gpu.length ? gpu : null, heap, pauses };
      running = false;
      current = null;
      frames = [];
      pending = [];
      gl = null;
      timer = null;
      return result;
    },
  };
}

function quantile(values: readonly number[], share: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
}

const fps = (frames: readonly SpeedTestFrame[]): number => {
  const ms = frames.reduce((sum, frame) => sum + frame.ms, 0);
  return ms > 0 ? (frames.length * 1000) / ms : 0;
};

const ms = (value: number): string => (value < 10 ? value.toFixed(1) : String(Math.round(value)));
/** The middle frame's and, after the slash, one of the slowest twentieth. */
const spread = (values: readonly number[]): string => `${ms(quantile(values, 0.5))} / ${ms(quantile(values, 0.95))}`;
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** The report as plain text: read by a person first, so in words, one fact to a line. */
export function speedTestReport(
  { frames, gpu, heap, pauses }: SpeedTestResult,
  device: SpeedTestDevice,
  /** Lines of its own to end on (drawProbe.ts). */
  after: readonly string[] = [],
): string {
  const seconds = frames.reduce((sum, frame) => sum + frame.ms, 0) / 1000;
  const head = [
    'Terminal Velocity speed test',
    `Build ${device.build}`,
    `Device: ${device.graphics}, ${device.cores ?? '?'} cores, ${device.memoryGb ?? '?'} GB, ${device.browser}`,
    `Screen ${device.screen.width}x${device.screen.height} at ${Number(device.screen.ratio.toFixed(2))}, drawn at ${device.drawn.width}x${device.drawn.height}`,
    `Settings: ${device.settings}`,
    `${clock(device.hour * 60)} in the game${device.place ? `, at ${device.place.lat.toFixed(4)}, ${device.place.lng.toFixed(4)}` : ''}`,
  ];
  if (!frames.length) return [...head, '', 'No frames were recorded.'].join('\n');

  const starts: number[] = [];
  let at = 0;
  for (const frame of frames) {
    starts.push(at / 1000);
    at += frame.ms;
  }
  const early = frames.filter((_frame, index) => starts[index] < EDGE_SECONDS);
  const late = frames.filter((_frame, index) => starts[index] >= seconds - EDGE_SECONDS);
  const of = (pick: (frame: SpeedTestFrame) => number) => frames.map(pick);
  const over = (limit: number) => frames.filter((frame) => frame.ms > limit).length;
  const qualities = of((frame) => frame.quality * 100);
  const modes = new Map<string, number>();
  for (const frame of frames) modes.set(frame.mode, (modes.get(frame.mode) ?? 0) + frame.ms / 1000);
  const distance = frames.reduce((sum, frame) => sum + (frame.speed * frame.ms) / 1000, 0);
  const slowest = frames.map((frame, index) => ({ frame, start: starts[index] }))
    .sort((a, b) => b.frame.ms - a.frame.ms).slice(0, SLOWEST_SHOWN);

  return [
    ...head,
    '',
    `${fps(frames).toFixed(1)} fps over ${Math.round(seconds)} s (${frames.length} frames)`,
    `First ${EDGE_SECONDS} s ${fps(early).toFixed(1)} fps, last ${EDGE_SECONDS} s ${fps(late).toFixed(1)} fps`,
    `Quality ${Math.round(Math.min(...qualities))} to ${Math.round(Math.max(...qualities))}%`,
    `Frames over 33 ms: ${over(33)}, over 50: ${over(50)}, over 100: ${over(100)}, over 200: ${over(200)}`,
    '',
    'Milliseconds a frame, middle / slow',
    `Whole frame: ${spread(of((frame) => frame.ms))}`,
    `Change from one frame to the next: ${spread(frames.slice(1).map((frame, index) => Math.abs(frame.ms - frames[index].ms)))}`,
    `Game: ${spread(of((frame) => frame.game))}`,
    `  building the world: ${spread(of((frame) => frame.parts.build))}`,
    `  ticks: ${spread(of((frame) => frame.parts.ticks))} (${quantile(of((frame) => frame.steps), 0.5)} a frame)`,
    `  of which physics: ${spread(of((frame) => frame.parts.physics))}`,
    `Handing over the drawing: ${spread(of((frame) => frame.parts.draw))}`,
    `Other work and waiting: ${spread(of((frame) => Math.max(0, frame.ms - frame.game - frame.parts.draw)))}`,
    `Graphics chip: ${gpu ? spread(gpu) : 'not told by this browser'}`,
    `Drawn: ${Math.round(quantile(of((frame) => frame.calls), 0.5))} pieces, ${Math.round(quantile(of((frame) => frame.triangles), 0.5) / 1000)} thousand triangles`,
    '',
    `Time: ${[...modes].sort((a, b) => b[1] - a[1]).map(([mode, time]) => `${mode} ${Math.round(time)} s`).join(', ')}`,
    `Went ${Math.round(distance)} m, top ${Math.round(Math.max(...of((frame) => frame.speed)) * 3.6)} km/h`,
    ...(heap ? [`Memory ${Math.round(heap.startMb)} MB, at most ${Math.round(heap.peakMb)} MB, ${heap.cleanUps} clean-ups`] : []),
    ...(pauses ? [`Left out: ${pauses} gaps over ${PAUSE_MS / 1000} s`] : []),
    `Slowest: ${slowest.map(({ frame, start }) => `${clock(start)} ${Math.round(frame.ms)} ms (building ${ms(frame.parts.build)}, ticks ${ms(frame.parts.ticks)}, drawing ${ms(frame.parts.draw)})`).join('; ')}`,
    ...(after.length ? ['', ...after] : []),
  ].join('\n');
}
