import { useRef } from 'react';

import type { GpsSpan } from '@/game/gps/gpsScreen';
import type { LedPlace } from '@/game/lookFor';
import type { Objective } from '@/game/quests/objectives';
import { Icon } from '@/ui/components/Icon';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import './gps.css';

const SPANS: ReadonlyArray<{ value: GpsSpan; label: string }> = [
  { value: 'near', label: 'Near' }, { value: 'mid', label: 'Middle' }, { value: 'far', label: 'Far' },
];

/** Where the GPS is set: what it leads to, and the map on screen. */
export function GpsPanel({
  goalName, objectives, ledId, shown, span, onLead, onStop, onChooseOnMap, onLookFor, onShown, onSpan, onClose,
}: {
  goalName: string | null;
  objectives: readonly Objective[];
  ledId: string | null;
  shown: boolean;
  span: GpsSpan;
  onLead: (place: LedPlace) => void;
  onStop: () => void;
  onChooseOnMap: () => void;
  onLookFor: () => void;
  onShown: (shown: boolean) => void;
  onSpan: (span: GpsSpan) => void;
  onClose: () => void;
}) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  return (
    <section ref={panelRef} className="game-menu goal-panel" data-game-panel tabIndex={-1} role="dialog" aria-label="GPS">
      <div className="game-menu-title">
        <h2>GPS</h2>
        <button type="button" onClick={onClose} aria-label="Close GPS"><Icon name="close" size={16} /></button>
      </div>
      <div className="gps-goal">
        <span>Guiding to<strong>{goalName ?? 'Nowhere yet'}</strong></span>
        {goalName ? <button type="button" onClick={onStop}>Stop</button> : null}
      </div>
      <div role="group" aria-label="Guide me to">
        {objectives.map(({ id, title, place }) => (place && place.id !== ledId ? (
          <button key={id} type="button" className="game-menu-item" onClick={() => { onLead(place); onClose(); }}>
            <Icon name="objectives" size={15} /><span className="game-menu-label">{title}</span>
          </button>
        ) : null))}
        <button type="button" className="game-menu-item" onClick={onLookFor}>
          <Icon name="pin" size={15} /><span className="game-menu-label">Look for a type of place</span>
        </button>
        <button type="button" className="game-menu-item" onClick={onChooseOnMap}>
          <Icon name="map" size={15} /><span className="game-menu-label">Choose on the map</span>
        </button>
      </div>
      <label className="game-menu-item game-menu-switch">
        <Icon name="satnav" size={15} />
        <span className="game-menu-label">Map on screen</span>
        <input type="checkbox" role="switch" checked={shown} onChange={(event) => onShown(event.target.checked)} />
      </label>
      <div className="choice-switch gps-span" role="group" aria-label="How far the map reaches">
        {SPANS.map(({ value, label }) => (
          <button key={value} type="button" aria-pressed={value === span} onClick={() => onSpan(value)}>{label}</button>
        ))}
      </div>
    </section>
  );
}
