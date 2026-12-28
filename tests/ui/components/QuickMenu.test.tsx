import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { QUICK_MENU } from '@/game/quickMenu';
import { QuickMenu } from '@/ui/components/QuickMenu';
import type { QuickActions } from '@/ui/quickActions';

function actionsWith(overrides: Partial<QuickActions>): QuickActions {
  return { ...Object.fromEntries(QUICK_MENU.map(({ id }) => [id, { onPress: vi.fn() }])), ...overrides } as QuickActions;
}

describe('QuickMenu', () => {
  it('draws the chosen buttons in their own order, less those that would do nothing now', () => {
    render(<QuickMenu shown={['radio', 'headlights', 'map']} actions={actionsWith({ headlights: null })} />);
    expect(screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual(['Map', 'Radio']);
  });

  it('draws nothing when nothing is chosen', () => {
    const { container } = render(<QuickMenu shown={[]} actions={actionsWith({})} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('says what is on and what is waiting', () => {
    render(<QuickMenu shown={['objectives', 'radio', 'phone']} actions={actionsWith({
      radio: { onPress: vi.fn(), pressed: true }, phone: { onPress: vi.fn(), waiting: 2 },
      objectives: { onPress: vi.fn(), open: 3 },
    })} />);
    expect(screen.getByRole('button', { name: 'Radio' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Phone, 2 unread' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Objectives, 3 open' })).toHaveTextContent('3');
  });

  it('has no number on it when none are open', () => {
    render(<QuickMenu shown={['objectives']} actions={actionsWith({ objectives: { onPress: vi.fn(), open: 0 } })} />);
    expect(screen.getByRole('button', { name: 'Objectives' })).toHaveTextContent('');
  });

  it('answers a click once', () => {
    const onPress = vi.fn();
    render(<QuickMenu shown={['map']} actions={actionsWith({ map: { onPress } })} />);
    const button = screen.getByRole('button', { name: 'Map' });
    fireEvent.pointerUp(button, { pointerType: 'mouse' });
    fireEvent.click(button);
    expect(onPress).toHaveBeenCalledExactlyOnceWith(button);
  });
});
