import { useState, useSyncExternalStore } from 'react';
import { clearLog, getLog, subscribe, type LogEntry } from '@/game/gameLogger';

function formatTime(timestampMs: number): string {
  return new Date(timestampMs).toLocaleTimeString('sv-SE', { hour12: false });
}

/**
 * What each filter shows. The system log's own categories, plus the older one-word ones
 * App logs under (a mode change is play, a world status is streaming), so a filter finds
 * everything about its subject whichever code path said it.
 */
const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'build', label: 'Builds', test: (entry: LogEntry) => entry.category === 'build' },
  { id: 'stream', label: 'Streaming', test: (entry: LogEntry) => ['stream', 'world', 'load'].includes(entry.category) },
  { id: 'render', label: 'Render', test: (entry: LogEntry) => entry.category === 'render' },
  {
    id: 'game',
    label: 'Game',
    test: (entry: LogEntry) => ['game', 'mode', 'camera', 'bus', 'vehicles', 'story'].includes(entry.category),
  },
  { id: 'problems', label: 'Problems', test: (entry: LogEntry) => entry.level === 'warn' || entry.level === 'error' },
] as const;
type FilterId = (typeof FILTERS)[number]['id'];

/** A system entry is labelled SYS rather than DEBUG: it is the system log, not a level. */
const levelLabel = (entry: LogEntry) => (entry.level === 'debug' ? 'sys' : entry.level);

/** Newest first, no auto-scroll to manage — simpler than the "auto-scroll to
 * the newest, at the bottom" original sketch, and just as readable in a small
 * fixed panel. Pausing holds what is on screen while the log runs on underneath:
 * with the system log on, a street rebuild scrolls the line being read away. */
export function DevGameLogPanel({ onClose }: { onClose: () => void }) {
  const entries = useSyncExternalStore(subscribe, getLog);
  const [filter, setFilter] = useState<FilterId>('all');
  const [held, setHeld] = useState<readonly LogEntry[] | null>(null);
  const shown = held ?? entries;
  const test = FILTERS.find((candidate) => candidate.id === filter)!.test;
  const newestFirst = shown.filter(test).reverse();

  return (
    <div className="dev-overlay dev-telemetry dev-log-panel" role="region" aria-label="Game log">
      <div className="dev-overlay-titlebar">
        <span className="dev-overlay-title">LOG</span>
        <button type="button" className="dev-overlay-close" aria-label="Close game log" onClick={onClose}>×</button>
      </div>
      <div className="dev-section-header">
        <span>{held ? `${newestFirst.length} shown, paused` : `${newestFirst.length} of ${entries.length} events`}</span>
        <button
          type="button"
          className="text-button"
          aria-pressed={held !== null}
          onClick={() => setHeld(held ? null : entries)}
        >
          {held ? 'Resume' : 'Pause'}
        </button>
        <button type="button" className="text-button" onClick={() => { setHeld(null); clearLog(); }}>Clear</button>
      </div>
      <div className="dev-log-filters" role="group" aria-label="Log filter">
        {FILTERS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            className="dev-log-filter"
            aria-pressed={filter === id}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="dev-event-log">
        {newestFirst.length === 0 ? (
          <p className="dev-event-empty">No events yet.</p>
        ) : (
          newestFirst.map((entry: LogEntry) => (
            <div key={entry.id} className="dev-event" data-event-type={entry.level}>
              <div className="dev-event-line">
                <span className="dev-event-type">{levelLabel(entry)}</span>
                <time>{formatTime(entry.timestampMs)}</time>
              </div>
              <span>[{entry.category}] {entry.message}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
