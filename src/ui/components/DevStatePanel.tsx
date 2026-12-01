import type { QuestLogEntry } from '@/story/storyEngine';

/**
 * Live game-state readout, next to the perf/log panels: the story engine's progress,
 * otherwise only visible by reading localStorage by hand. Quest log and flags are passed
 * straight from App's own React state, which already re-renders on every unlock.
 */
export function DevStatePanel({
  questLog,
  storyFlags,
  onClose,
}: {
  questLog: QuestLogEntry[];
  storyFlags: readonly string[];
  onClose: () => void;
}) {
  const latestQuests = [...questLog].reverse().slice(0, 8);

  return (
    <div className="dev-overlay dev-state-panel" role="region" aria-label="Game state">
      <div className="dev-overlay-titlebar">
        <span className="dev-overlay-title">STATE</span>
        <button type="button" className="dev-overlay-close" aria-label="Close game state" onClick={onClose}>×</button>
      </div>
      <div className="dev-section-header">Story flags ({storyFlags.length})</div>
      <div className="dev-section-body">
        {storyFlags.length === 0 ? (
          <p className="dev-event-empty">No flags set yet.</p>
        ) : (
          storyFlags.map((flag) => <div className="dev-row" key={flag}><span className="dev-row-label">{flag}</span></div>)
        )}
      </div>
      <div className="dev-section-header">Quest log ({questLog.length})</div>
      <div className="dev-event-log">
        {latestQuests.length === 0 ? (
          <p className="dev-event-empty">No beats unlocked yet.</p>
        ) : (
          latestQuests.map((entry) => (
            <div key={`${entry.projectId}:${entry.beatId}`} className="dev-event" data-event-type="info">
              <div className="dev-event-line">
                <span className="dev-event-type">{entry.projectId}</span>
              </div>
              <span>{entry.title}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
