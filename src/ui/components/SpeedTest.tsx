import { useEffect, useRef, useState, type RefObject } from 'react';
import type { TerminalVelocityRuntime } from '@/game/terminalVelocityRuntime';
import { SPEED_TEST_SECONDS } from '@/performance/speedTest';
import './speed-test.css';

/** Seldom, and in here rather than in App: what the count redraws is measured with the rest. */
const POLL_MS = 1000;

/**
 * The speed test, from the menu: a minute of ordinary play recorded, then a report to copy
 * and paste. Starts as it is mounted; the runtime does the measuring (performance/speedTest.ts).
 */
export function SpeedTest({ runtimeRef, onClose }: {
  runtimeRef: RefObject<TerminalVelocityRuntime | null>;
  onClose: () => void;
}) {
  const [run, setRun] = useState(0);
  const [left, setLeft] = useState(SPEED_TEST_SECONDS);
  const [report, setReport] = useState<string | null>(null);
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const runtime = runtimeRef.current;
    if (!runtime) return undefined;
    setLeft(SPEED_TEST_SECONDS);
    setReport(null);
    setCopied('no');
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

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report ?? '');
      setCopied('yes');
    } catch {
      // Refused: selected instead, so the phone's own Copy is one press away.
      textRef.current?.focus();
      textRef.current?.select();
      setCopied('failed');
    }
  };

  if (report === null) {
    return (
      <div className="speed-test-recording" role="status" aria-label="Speed test">
        {left > 0 ? <span>Drive around: <b>{left} s</b></span> : <span>Timing the picture. It will flicker.</span>}
        <button type="button" onClick={onClose}>Cancel</button>
      </div>
    );
  }
  return (
    <section className="speed-test-report" role="dialog" aria-label="Speed test report">
      <div className="panel-heading">
        <div><small>SPEED TEST</small><h2>Report</h2></div>
        <button type="button" aria-label="Close speed test" onClick={onClose}>×</button>
      </div>
      <textarea ref={textRef} readOnly aria-label="Report" value={report} />
      <div className="speed-test-actions">
        <button type="button" className="primary" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy report'}
        </button>
        <button type="button" onClick={() => setRun((value) => value + 1)}>Record again</button>
      </div>
      {copied === 'failed' ? <p role="alert">The browser would not copy it. The text is selected: copy it from there.</p> : null}
    </section>
  );
}
