import { useEffect, useRef, useState, type RefObject } from 'react';
import type { TerminalVelocityRuntime } from '@/game/terminalVelocityRuntime';
import { runSpeedTest, SPEED_TEST_LEGS, type SpeedTestStep } from '@/game/speedTestRun';
import { resolveGuideRoute } from '@/game/vehicles/busCorridor';
import { LOAD_MEASURE } from '@/performance/loadMarks';
import { SpeedTestReport } from './SpeedTestReport';
import './speed-test.css';

/** Keeps the screen on: nobody touches the phone for minutes, and with the screen the frames
 * stop too. Asked for again on coming back, as the browser lets go of it with the page. */
function useScreenKeptOn(): void {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let over = false;
    const ask = () => {
      if (document.visibilityState !== 'visible') return;
      // Refused under a battery saver, where the test runs all the same.
      void navigator.wakeLock?.request('screen').then((held) => {
        if (over) void held.release();
        else lock = held;
      }).catch(() => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', ask);
      void lock?.release();
    };
  }, []);
}

function stepText({ left }: SpeedTestStep) {
  if (left === null) return 'loading';
  if (left === 0) return 'timing the picture';
  return <b>{left} s</b>;
}

/** The automatic speed test (game/speedTestRun.ts), in the page loaded for it: how far it has
 * got, then its report, which posts itself. */
export function AutoSpeedTest({ runtimeRef, ready, setHour, onLeave }: {
  runtimeRef: RefObject<TerminalVelocityRuntime | null>;
  /** The first world is up and the player is in it. */
  ready: boolean;
  setHour: (hour: number) => void;
  /** Back to the game as it was, finished or not. */
  onLeave: () => void;
}) {
  const [step, setStep] = useState<SpeedTestStep>({ leg: 0, label: SPEED_TEST_LEGS[0].label, left: null });
  const [report, setReport] = useState<string | null>(null);
  const setHourRef = useRef(setHour);
  useEffect(() => { setHourRef.current = setHour; }, [setHour]);
  useScreenKeptOn();

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!ready || !runtime) return undefined;
    const controller = new AbortController();
    runSpeedTest({
      runtime,
      // Down the middle of the streets, as when the first report was made: auto drive's own way
      // has since moved into its lane, and every report must be of the same drive.
      resolveRoute: resolveGuideRoute,
      setHour: (hour) => setHourRef.current(hour),
      onStep: setStep,
      firstLoadMs: performance.getEntriesByName?.(LOAD_MEASURE)[0]?.duration ?? null,
      signal: controller.signal,
    }).then(setReport, (error: unknown) => {
      if (!controller.signal.aborted) setReport(`Terminal Velocity automatic speed test\nIt stopped: ${String(error)}`);
    });
    return () => controller.abort();
  }, [ready, runtimeRef]);

  if (report !== null) {
    return (
      <SpeedTestReport title="AUTOMATIC SPEED TEST" report={report} postAtOnce closeLabel="Back to the game" onClose={onLeave}>
        <button type="button" onClick={onLeave}>Back to the game</button>
      </SpeedTestReport>
    );
  }
  return (
    <div className="speed-test-recording" role="status" aria-label="Automatic speed test">
      <span>Speed test {step.leg + 1}/{SPEED_TEST_LEGS.length}, {step.label}: {stepText(step)}</span>
      <button type="button" onClick={onLeave}>Stop</button>
    </div>
  );
}
