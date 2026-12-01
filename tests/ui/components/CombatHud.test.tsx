import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CombatHud } from '@/ui/components/CombatHud';
import type { CombatReading } from '@/game/combat/combatSystem';

const reading: CombatReading = {
  weapon: 'pistol', hp: 100, maxHp: 100, enemiesOn: false, enemies: 0, kills: 0, destroyed: 0, ammo: 12,
};

describe('CombatHud', () => {
  it('names the gun in hand with the rounds left in it', () => {
    render(<CombatHud reading={reading} />);
    expect(screen.getByText('PISTOL 12')).toBeInTheDocument();
  });

  it('says so when the gun in hand is empty', () => {
    render(<CombatHud reading={{ ...reading, ammo: 0 }} />);
    expect(screen.getByText('PISTOL OUT OF AMMO')).toBeInTheDocument();
  });

  it('names the crowbar alone, which needs nothing', () => {
    render(<CombatHud reading={{ ...reading, weapon: 'crowbar', ammo: null }} />);
    expect(screen.getByText('CROWBAR')).toBeInTheDocument();
  });
});
