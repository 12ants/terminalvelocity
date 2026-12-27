import { useRef, useState } from 'react';

import { LOOK_FOR, LOOK_FOR_TYPES } from '@/game/lookFor';
import { distanceWords } from '@/game/placeTags';
import { Icon } from '@/ui/components/Icon';
import { LandmarkSearch } from '@/ui/components/LandmarkSearch';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import type { LookForState } from '@/ui/hooks/useLookFor';
import { SEARCH_RADIUS } from '@/world/providers/poiSearch';
import './look-for.css';

function statusLine({ type, places, phase }: LookForState): string | null {
  if (!type || places.length) return null;
  if (phase === 'searching') return 'Looking…';
  if (phase === 'failed') return 'The map could not be read. Trying again…';
  return `None within ${SEARCH_RADIUS / 1000} km`;
}

/** The nearest of the type looked for, each a button that leads there. */
function PlaceList({ look, onClose }: { look: LookForState; onClose: () => void }) {
  const { type, places, pickedId } = look;
  const status = statusLine(look);
  if (!type) return null;
  return (
    <>
      <div aria-live="polite">{status ? <p className="look-for-status">{status}</p> : null}</div>
      {places.length ? (
        <ul className="look-for-places" aria-label={`Nearest: ${LOOK_FOR[type].label}`}>
          {places.map((place) => (
            <li key={place.id}>
              <button
                type="button"
                aria-pressed={place.id === pickedId}
                onClick={() => {
                  if (place.id === pickedId) look.pick(null);
                  else {
                    look.pick(place.id);
                    // Out of the way of the tag that now leads there.
                    onClose();
                  }
                }}
              >
                <span>{place.name ?? LOOK_FOR[type].one}</span>
                <small>{distanceWords(place.distance)}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** Choosing a type of place to look for, and then, in its place, one of the nearest of them:
 * with both up at once, a phone showed the types and left what was found out of sight. */
export function LookForPanel({ look, onClose }: { look: LookForState; onClose: () => void }) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  const { type } = look;
  const [choosing, setChoosing] = useState(type === null);
  const listed = type !== null && !choosing;
  return (
    <section ref={panelRef} className="world-panel look-for-panel" data-game-panel tabIndex={-1} role="dialog" aria-label="Look for">
      <div className="panel-heading">
        <h2>{listed ? LOOK_FOR[type].label : 'Look for'}</h2>
        <button type="button" onClick={onClose} aria-label="Close look for"><Icon name="close" size={18} /></button>
      </div>
      {listed ? (
        <button type="button" className="look-for-back" onClick={() => setChoosing(true)}>
          <Icon name="chevron" size={13} />All types
        </button>
      ) : null}
      {/* Over the types and over the landmarks: a name typed among the hotels finds none. */}
      {listed && type !== 'landmark' ? <PlaceList look={look} onClose={onClose} /> : (
        <LandmarkSearch
          getHere={look.getHere}
          onPick={(landmark) => {
            look.pickLandmark(landmark);
            onClose();
          }}
        >
          {listed ? <PlaceList look={look} onClose={onClose} /> : (
            <div className="look-for-types" role="group" aria-label="Types of place">
              {LOOK_FOR_TYPES.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={type === value}
                  onClick={() => {
                    // The one already looked for goes back to its list, with nothing lost.
                    if (type !== value) look.choose(value);
                    setChoosing(false);
                  }}
                >
                  {LOOK_FOR[value].label}
                </button>
              ))}
            </div>
          )}
        </LandmarkSearch>
      )}
    </section>
  );
}

/**
 * What is being looked for, on screen for as long as it is: the way back to the list, and
 * the way to stop. Without it the ordinary names would be gone with nothing to say why.
 */
export function LookForBar({ look, onOpen }: { look: LookForState; onOpen: (trigger: HTMLElement) => void }) {
  if (!look.type && !look.led) return null;
  const note = look.led ? look.led.errand : statusLine(look);
  return (
    <div className="look-for-bar" role="group" aria-label="Looking for">
      <button type="button" className="look-for-open" onClick={(event) => onOpen(event.currentTarget)}>
        <Icon name="pin" size={14} />
        <span>{look.type ? LOOK_FOR[look.type].label : look.led?.name}</span>
        {note ? <small>{note}</small> : null}
      </button>
      <button type="button" aria-label="Stop looking" onClick={() => look.choose(null)}><Icon name="close" size={14} /></button>
    </div>
  );
}
