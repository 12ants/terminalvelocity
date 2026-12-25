import { useRef } from 'react';

import { RADIO_STATIONS, RADIO_STATION_IDS, type RadioStationId } from '@/game/audio/radioStations';
import { Icon } from '@/ui/components/Icon';
import { SettingRow } from '@/ui/components/SettingRow';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';
import './radio-panel.css';

export interface RadioControls {
  on: boolean;
  station: RadioStationId;
  /** 0..1. */
  volume: number;
  /** The song now heard, or null between songs and before the first press lets sound out. */
  title: string | null;
  onPower: (on: boolean) => void;
  onStation: (station: RadioStationId) => void;
  onVolume: (volume: number) => void;
  onNextTrack: () => void;
}

/**
 * The radio in the game menu: a switch, and the rest of it only while it is on, so a menu
 * opened for something else is one row longer and not nine.
 */
export function RadioPanel({ on, station, volume, title, onPower, onStation, onVolume, onNextTrack, full = false }: RadioControls & {
  /** The stations with the radio off too, where the radio is all that was asked for. */
  full?: boolean;
}) {
  return (
    <div className="radio-panel">
      <SettingRow info="radio" label="Radio">
        <label className="game-menu-item game-menu-switch">
          <Icon name="music" size={15} />
          <span className="game-menu-label">Radio</span>
          <kbd>M</kbd>
          <input type="checkbox" role="switch" checked={on} onChange={(event) => onPower(event.target.checked)} />
        </label>
      </SettingRow>
      {on || full ? (
        <div className="radio-body" role="group" aria-label="Radio controls">
          {on ? (
            <div className="radio-playing">
              <span className="radio-title" aria-live="polite">{title ?? 'Tuning in…'}</span>
              <button type="button" className="radio-next" onClick={onNextTrack}>Next song</button>
            </div>
          ) : null}
          <div role="group" aria-label="Station">
            {RADIO_STATION_IDS.map((id) => {
              const { name, frequency, plays } = RADIO_STATIONS[id];
              return (
                <button
                  key={id}
                  type="button"
                  className="game-menu-item radio-station"
                  aria-pressed={on && id === station}
                  onClick={() => {
                    onStation(id);
                    if (!on) onPower(true);
                  }}
                >
                  <span className="radio-frequency">{frequency}</span>
                  <span className="game-menu-label">{name}<small>{plays}</small></span>
                </button>
              );
            })}
          </div>
          <label className="radio-volume">
            <span>Volume</span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={Math.round(volume * 100)}
              onChange={(event) => onVolume(Number(event.target.value) / 100)}
            />
          </label>
          <p className="game-menu-note"><kbd>,</kbd> <kbd>.</kbd> change station</p>
        </div>
      ) : null}
    </div>
  );
}

/** The radio by itself, from its button on the screen (quickMenu.ts): where the game menu's
 * column stands, and as narrow, so the game is played on beside it. */
export function RadioMenu({ radio, onClose }: { radio: RadioControls; onClose: () => void }) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose, true);
  return (
    <section ref={panelRef} className="game-menu radio-menu" data-game-panel tabIndex={-1} role="dialog" aria-label="Radio">
      <RadioPanel {...radio} full />
    </section>
  );
}
