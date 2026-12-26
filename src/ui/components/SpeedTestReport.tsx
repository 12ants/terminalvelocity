import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { postSpeedTestReport, type PostedReport } from '@/performance/postSpeedTestReport';
import './speed-test.css';

/** A finished speed test's report: posted to the gist, or copied by hand. */
export function SpeedTestReport({ title, report, postAtOnce = false, closeLabel, onClose, children }: {
  title: string;
  report: string;
  /** Posts without being asked, for the test nobody is watching. */
  postAtOnce?: boolean;
  closeLabel: string;
  onClose: () => void;
  /** Further buttons. */
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const [posted, setPosted] = useState<PostedReport | 'no' | 'posting'>('no');
  const textRef = useRef<HTMLTextAreaElement>(null);
  const askedRef = useRef(false);

  const post = useCallback(async () => {
    setPosted('posting');
    setPosted(await postSpeedTestReport(report));
  }, [report]);
  useEffect(() => {
    // Once, though React's development mode mounts twice.
    if (!postAtOnce || askedRef.current) return;
    askedRef.current = true;
    void post();
  }, [post, postAtOnce]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied('yes');
    } catch {
      // Refused: selected instead, so the phone's own Copy is one press away.
      textRef.current?.focus();
      textRef.current?.select();
      setCopied('failed');
    }
  };

  const done = typeof posted === 'object' && posted.ok;
  return (
    <section className="speed-test-report" role="dialog" aria-label="Speed test report">
      <div className="panel-heading">
        <div><small>{title}</small><h2>Report</h2></div>
        <button type="button" aria-label={closeLabel} onClick={onClose}>×</button>
      </div>
      <textarea ref={textRef} readOnly aria-label="Report" value={report} />
      <div className="speed-test-actions">
        <button type="button" className="primary" disabled={posted === 'posting' || done} onClick={() => void post()}>
          {posted === 'posting' ? 'Posting' : done ? 'Posted' : posted === 'no' ? 'Post report' : 'Post again'}
        </button>
        <button type="button" onClick={() => void copy()}>{copied === 'yes' ? 'Copied' : 'Copy report'}</button>
        {children}
      </div>
      {typeof posted === 'object'
        ? posted.ok
          ? <p role="status">Posted to <a href={posted.url} target="_blank" rel="noreferrer">the speed test gist</a>.</p>
          : <p role="alert">{posted.why} You can copy it instead.</p>
        : null}
      {copied === 'failed' ? <p role="alert">The browser would not copy it. The text is selected: copy it from there.</p> : null}
    </section>
  );
}
