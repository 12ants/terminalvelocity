import type { FuelReading } from '@/game/vehicles/fuel';
import './fuel-gauge.css';

/**
 * The tank of the vehicle being driven, and the button that pours a carried gas can into it.
 *
 * Not gated on the HUD's visibility, which boots hidden, for the stamina meter's reason: a
 * car that stops with nothing on screen to say why reads as broken. The button is there only
 * while a can is carried and would go in, so a full tank shows a bar and nothing to press.
 */
export function FuelGauge({ reading, onRefuel }: { reading: FuelReading | null; onRefuel: () => void }) {
  if (!reading) return null;
  const canPour = reading.cans > 0 && reading.room;
  return (
    <div className={['fuel-gauge', reading.low ? 'is-low' : ''].filter(Boolean).join(' ')}>
      <div className="fuel-row">
        <span className="fuel-label" aria-hidden="true">{reading.empty ? 'OUT OF GAS' : 'GAS'}</span>
        <div
          className="fuel-track"
          role="meter"
          aria-label="Gas"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={reading.percent}
        >
          <div className="fuel-fill" style={{ width: `${reading.percent}%` }} />
        </div>
      </div>
      {canPour ? (
        <button
          type="button"
          className="fuel-pour"
          aria-keyshortcuts="G"
          onClick={(event) => {
            // Off the button at once, so Space is the handbrake again and not a second can.
            event.currentTarget.blur();
            onRefuel();
          }}
        >
          <span className="fuel-key">G ·</span> POUR A GAS CAN ({reading.cans})
        </button>
      ) : null}
      {reading.empty && !canPour ? <p className="fuel-hint">Try a filling station’s pumps, or another car.</p> : null}
    </div>
  );
}
