import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QUICK_MENU, type QuickMenuId } from '@/game/quickMenu';
import { GameMenu } from '@/ui/components/GameMenu';
import type { QuickAction, QuickActions } from '@/ui/quickActions';

function renderMenu(overrides: Partial<Record<QuickMenuId, QuickAction | null>> = {}) {
  const actions = { ...Object.fromEntries(QUICK_MENU.map(({ id }) => [id, { onPress: vi.fn() }])), ...overrides } as QuickActions;
  render(<GameMenu actions={actions} onPress={(_, action) => action.onPress(document.body)} />);
  return actions;
}

describe('GameMenu', () => {
  it('has every button that would do something now, and no other', () => {
    renderMenu({ phone: null, gps: null, headlights: null });
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label')))
      .toEqual(QUICK_MENU.filter(({ id }) => id !== 'phone' && id !== 'gps' && id !== 'headlights').map(({ label }) => label));
  });

  it('shows what a button would do now, what is on, and what is waiting', () => {
    renderMenu({
      bus: { onPress: vi.fn(), pressed: true, detail: 'Get off' },
      phone: { onPress: vi.fn(), waiting: 2 },
    });
    const bus = screen.getByRole('button', { name: 'Bus route, Get off' });
    expect(bus).toHaveAttribute('aria-pressed', 'true');
    expect(bus).toHaveTextContent('Get off');
    expect(screen.getByRole('button', { name: 'Phone, 2 unread' })).toHaveTextContent('2');
  });

  it('answers a click once, and a second finger while the first is on the stick', () => {
    const { map } = renderMenu();
    const button = screen.getByRole('button', { name: 'Map' });
    fireEvent.click(button);
    expect(map?.onPress).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(button, { pointerType: 'touch', isPrimary: false });
    expect(map?.onPress).toHaveBeenCalledTimes(2);
  });
});
