import type { CombatReading } from '@/game/combat/combatSystem';
import { WEAPONS } from '@/game/combat/weapons';
import './combat-hud.css';

/**
 * The walker's health, the weapon in hand and the tally, in one strip above the stamina
 * meter.
 *
 * Shown only while there is a fight to speak of: a weapon drawn, enemies switched on, or
 * health still coming back after they were switched off. A player who never presses 1 or
 * K never sees it. Not gated on the HUD's visibility, which boots hidden, for the reason
 * the stamina meter is not: being hit with no health bar is being hit blind.
 */
/** The weapon in hand, and for a gun the rounds left in it. */
function weaponLine(reading: CombatReading): string {
  if (!reading.weapon) return 'UNARMED';
  const label = WEAPONS[reading.weapon].label;
  if (reading.ammo === null) return label;
  return reading.ammo > 0 ? `${label} ${reading.ammo}` : `${label} OUT OF AMMO`;
}

export function CombatHud({ reading }: { reading: CombatReading | null }) {
  if (!reading) return null;
  const hurt = reading.hp < reading.maxHp;
  if (!reading.weapon && !reading.enemiesOn && !reading.hordeOn && !hurt) return null;
  const share = reading.maxHp > 0 ? reading.hp / reading.maxHp : 0;
  return (
    <>
      {reading.scoped ? <div className="combat-scope" data-testid="scope" aria-hidden="true" /> : null}
      <div className="combat-hud" aria-label="Combat">
        <span className="combat-label" aria-hidden="true">HEALTH</span>
        <div
          className={share < 0.3 ? 'combat-track is-low' : 'combat-track'}
          role="meter"
          aria-label="Health"
          aria-valuemin={0}
          aria-valuemax={reading.maxHp}
          aria-valuenow={reading.hp}
        >
          <div className="combat-fill" style={{ width: `${share * 100}%` }} />
        </div>
        <span className={reading.ammo === 0 ? 'combat-weapon is-empty' : 'combat-weapon'}>{weaponLine(reading)}</span>
        {reading.enemiesOn || reading.hordeOn || reading.kills > 0
          ? <span className="combat-tally">{`${reading.hordeOn ? 'HORDE · ' : ''}KILLS ${reading.kills}`}</span> : null}
      </div>
    </>
  );
}
