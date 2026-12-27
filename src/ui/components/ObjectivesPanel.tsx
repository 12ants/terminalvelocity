import { useRef } from 'react';

import type { LedPlace } from '@/game/lookFor';
import type { Objective } from '@/game/quests/objectives';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import './gps.css';

/** What there is to do now, and each one's finder: pressed on, the tag and the GPS lead to
 * where it is done. */
export function ObjectivesPanel({ objectives, ledId, onLead, onStop, onClose }: {
  objectives: readonly Objective[];
  /** The place now led to, if any. */
  ledId: string | null;
  onLead: (place: LedPlace) => void;
  onStop: () => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  const current = objectives.filter(({ done }) => !done);
  const done = objectives.filter((objective) => objective.done);
  return (
    <section ref={panelRef} className="game-menu goal-panel" data-game-panel tabIndex={-1} role="dialog" aria-label="Objectives">
      <div className="game-menu-title">
        <h2>Objectives</h2>
        <button type="button" onClick={onClose} aria-label="Close objectives"><Icon name="close" size={16} /></button>
      </div>
      {current.length ? (
        <ul className="goal-list" aria-label="To do">
          {current.map(({ id, title, detail, place }) => {
            const led = !!place && place.id === ledId;
            return (
              <li key={id} data-led={led}>
                <strong>{title}</strong>
                <p>{detail}</p>
                {place ? (
                  <button type="button" aria-pressed={led} aria-label={`${led ? 'Stop showing' : 'Show'} the way: ${title}`}
                    onClick={() => {
                      if (led) onStop();
                      else {
                        onLead(place);
                        // Out of the way of the tag that now leads there.
                        onClose();
                      }
                    }}>
                    <Icon name="pin" size={14} />{led ? 'Stop showing' : 'Show the way'}
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : <p className="game-menu-note">Nothing to do right now.</p>}
      {done.length ? (
        <ul className="goal-done" aria-label="Done">
          {done.map(({ id, title }) => <li key={id}><s>{title}</s></li>)}
        </ul>
      ) : null}
    </section>
  );
}
