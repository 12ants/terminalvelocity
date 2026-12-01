import { pickupLine, type StaminaPickup, type StaminaReading } from '@/game/player/stamina';
import { BALL } from '@/game/gameplayConfig';
import { useTransient } from '@/ui/hooks/useTransient';
import './stamina-hud.css';

/**
 * The ball's stamina meter, and the line announcing an item picked up.
 *
 * Shown while the body is curled up or stamina is below its maximum, and otherwise gone: a
 * full bar nobody is using is chrome. Not gated on the HUD's visibility, which boots
 * hidden: a player who has curled up and is going up a wall needs to see how much climb is
 * left whether or not they have ever pressed Z, and the pickup line is the only sign an
 * item did anything.
 *
 * The bar's length is the maximum against the base, so each item visibly lengthens it, as
 * a PS2 grip gauge grew with every level; its fill eases between the notches the runtime
 * pushes (see BALL.stamina.meterStep).
 */
export function StaminaHud({ reading, pickup }: { reading: StaminaReading | null; pickup: StaminaPickup | null }) {
  // Keyed on the pickup object, a new one per item: at the cap two items running say the
  // same thing, and the second is still news.
  const shownPickup = useTransient(pickup, 2500);
  const showMeter = !!reading && (reading.balled || reading.current < reading.max);
  if (!showMeter && !shownPickup) return null;
  return (
    <div className="stamina-hud">
      {shownPickup ? <p className="stamina-pickup" aria-live="polite">{pickupLine(shownPickup)}</p> : null}
      {showMeter && reading ? (
        <div
          className={[
            'stamina-meter',
            reading.climbing ? 'is-climbing' : '',
            // Below what a climb needs to start: the wall will block until it has rested.
            reading.current < BALL.stamina.climbStartThreshold ? 'is-low' : '',
          ].filter(Boolean).join(' ')}
        >
          <span className="stamina-label" aria-hidden="true">STAMINA</span>
          <div
            className="stamina-track"
            role="meter"
            aria-label="Stamina"
            aria-valuemin={0}
            aria-valuemax={reading.max}
            aria-valuenow={reading.current}
            style={{ width: `${(reading.max / BALL.stamina.base) * 96}px` }}
          >
            <div className="stamina-fill" style={{ width: `${reading.max > 0 ? (reading.current / reading.max) * 100 : 0}%` }} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
