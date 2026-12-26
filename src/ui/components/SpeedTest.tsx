import { useEffect, useState, type RefObject } from 'react';
import type { TerminalVelocityRuntime } from '@/game/terminalVelocityRuntime';
import { SPEED_TEST_SECONDS } from '@/performance/speedTest';
import { SpeedTestReport } from './SpeedTestReport';
import './speed-test.css';

/** Seldom, and in here rather than in App: what the count redraws is measured with the rest. */
const POLL_MS = 1000;

/**
 * The speed test, from the menu: a minute of ordinary play recorded, then a report to post
 * or copy. Starts as it is mounted; the runtime does the measuring (performance/speedTest.ts).
 */
export function SpeedTest({ runtimeRef, onClose }: {
  runtimeRef: RefObject<TerminalVelocityRuntime | null>;
  onClose: () => void;
}) {
  const [run, setRun] = useState(0);
  const [left, setLeft] = useState(SPEED_TEST_SECONDS);
  const [report, setReport] = useState<string | null>(null);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return undefined;
    setLeft(SPEED_TEST_SECONDS);
    setReport(null);
    runtime.startSpeedTest();
    const timer = window.setInterval(() => {
      const remaining = runtime.speedTestLeft();
      if (remaining !== null) {
        setLeft(Math.ceil(remaining));
        return;
      }
      // Null too before the scene is there to be measured.
      const finished = runtime.finishSpeedTest();
      if (finished === null) return;
      window.clearInterval(timer);
      setReport(finished);
    }, POLL_MS);
    return () => {
      window.clearInterval(timer);
      runtime.finishSpeedTest();
    };
  }, [run, runtimeRef]);

  if (report === null) {
    return (
      <div className="speed-test-recording" role="status" aria-label="Speed test">
        {left > 0 ? <span>Drive around: <b>{left} s</b></span> : <span>Timing the picture. It will flicker.</span>}
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    );
  }
  return (
    <SpeedTestReport title="SPEED TEST" report={report} closeLabel="Close speed test" onClose={onClose}>
      <button type="button" onClick={() => setRun((value) => value + 1)}>Record again</button>
    </SpeedTestReport>
  );
}
