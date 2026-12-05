import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GameMenu } from '@/ui/components/GameMenu';
import { CHARACTER_IDS, CHARACTERS } from '@/game/player/characterCatalog';

function renderMenu(overrides: Partial<Parameters<typeof GameMenu>[0]> = {}) {
  const props: Parameters<typeof GameMenu>[0] = {
    visibility: { status: true, actions: true, context: true, controls: true },
    onRegion: vi.fn(),
    musicOn: false,
    onMusic: vi.fn(),
    mode: 'foot',
    cameraMode: 'chase',
    onCamera: vi.fn(),
    onMap: vi.fn(),
    onBus: vi.fn(),
    onRandomPlace: vi.fn(),
    onSpawnCar: vi.fn(),
    onSpawnVehicle: vi.fn(),
    onClearVehicles: vi.fn(),
    onToggleBlobForm: vi.fn(),
    blobControlScheme: 'direct',
    onToggleBlobControlScheme: vi.fn(),
    character: 'boxman',
    onCharacter: vi.fn(),
    inspectorEnabled: false,
    onInspector: vi.fn(),
    onInventory: vi.fn(),
    phoneUnread: 0,
    saveSlots: [null, null, null],
    onSaveGame: vi.fn(() => true),
    onLoadGame: vi.fn(),
    onSettings: vi.fn(),
    onRestart: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<GameMenu {...props} />);
  return props;
}

describe('GameMenu character choice', () => {
  it('lists every character under Player, the worn one pressed', () => {
    renderMenu({ character: 'diver' });
    fireEvent.click(screen.getByRole('button', { name: /Player/ }));
    const list = screen.getByRole('group', { name: 'Character' });
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(CHARACTER_IDS.map((id) => CHARACTERS[id].label));
    for (const [index, id] of CHARACTER_IDS.entries()) {
      expect(buttons[index].getAttribute('aria-pressed')).toBe(String(id === 'diver'));
    }
  });

  it('asks for the character pressed', () => {
    const props = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Player/ }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Character' })).getByRole('button', { name: 'Janitor' }));
    expect(props.onCharacter).toHaveBeenCalledWith('janitor');
  });
});
