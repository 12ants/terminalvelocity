import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CHARACTER_IDS, CHARACTERS } from '@/game/player/characterCatalog';
import { CharacterPanel, SavesPanel } from '@/ui/components/MenuPanels';
import { MultiplayerPanel } from '@/ui/components/MultiplayerPanel';

describe('CharacterPanel', () => {
  function renderPanel(character: Parameters<typeof CharacterPanel>[0]['character'] = 'boxman') {
    const onCharacter = vi.fn();
    render(<CharacterPanel mode="foot" character={character} onCharacter={onCharacter} onToggleBlobForm={vi.fn()}
      blobControlScheme="direct" onToggleBlobControlScheme={vi.fn()} onClose={vi.fn()} />);
    return onCharacter;
  }

  it('lists every character, the worn one pressed', () => {
    renderPanel('diver');
    const pressed = CHARACTER_IDS.map((id) => [id, screen.getByRole('button', { name: CHARACTERS[id].label }).getAttribute('aria-pressed')]);
    expect(pressed).toEqual(CHARACTER_IDS.map((id) => [id, String(id === 'diver')]));
  });

  it('asks for the character pressed', () => {
    const onCharacter = renderPanel();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Character' })).getByRole('button', { name: 'Janitor' }));
    expect(onCharacter).toHaveBeenCalledWith('janitor');
  });
});

describe('SavesPanel', () => {
  const autosave = {
    savedAt: 1_700_000_000_000, area: 'Sickla', place: { lng: 18.12, lat: 59.3 }, timeOfDay: 17.5,
    story: { flags: [], fired: [], questLog: [] },
    stamina: { max: 100, collected: [], origin: { lng: 18.1, lat: 59.3 }, cellMeters: 1 },
    places: { origin: { lng: 18.1, lat: 59.3 }, places: {} }, inventory: [],
  } as unknown as NonNullable<Parameters<typeof SavesPanel>[0]['autosave']>;

  function renderPanel(overrides: Partial<Parameters<typeof SavesPanel>[0]> = {}) {
    const props: Parameters<typeof SavesPanel>[0] = {
      slots: [null, null, null], onSave: vi.fn(() => true), onLoad: vi.fn(), autosave: null, onLoadAutosave: vi.fn(), onClose: vi.fn(),
      ...overrides,
    };
    render(<SavesPanel {...props} />);
    return props;
  }

  it('leaves the autosave row out while there is none', () => {
    renderPanel();
    expect(screen.queryByRole('button', { name: 'Load autosave' })).toBeNull();
  });

  it('lists the autosave above the slots, to load and not to save into', () => {
    const props = renderPanel({ autosave });
    expect(screen.getByText('Autosave')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save to autosave/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load autosave' }));
    expect(props.onLoadAutosave).toHaveBeenCalledTimes(1);
    expect(props.onLoad).not.toHaveBeenCalled();
  });

  it('says a slot was saved only when it was', () => {
    renderPanel({ onSave: (slot) => slot === 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Save to slot 1' }));
    expect(screen.queryByText('Saved just now')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save to slot 2' }));
    expect(screen.getByText('Saved just now')).toBeInTheDocument();
  });
});

function renderRoom(overrides: Partial<Parameters<typeof MultiplayerPanel>[0]> = {}) {
  const props: Parameters<typeof MultiplayerPanel>[0] = {
    room: null, status: null, name: '', onJoin: vi.fn(), onCreate: vi.fn(), onLeave: vi.fn(),
    onCopyLink: vi.fn(async () => true), chat: [], onSendChat: vi.fn(() => true), onGoTo: vi.fn(),
    ...overrides,
  };
  render(<MultiplayerPanel {...props} />);
  return props;
}

describe('MultiplayerPanel', () => {
  it('joins the room typed in, under the name typed in', () => {
    const props = renderRoom();
    const join = screen.getByRole('button', { name: 'Join room' });
    expect(join).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Ada  ' } });
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'Friday-Night' } });
    fireEvent.click(join);
    expect(props.onJoin).toHaveBeenCalledWith('friday-night', 'Ada');
  });

  it('creates a room without a code', () => {
    const props = renderRoom();
    fireEvent.click(screen.getByRole('button', { name: 'Create a new room' }));
    expect(props.onCreate).toHaveBeenCalledWith('');
  });

  it('shows who is in the room and leaves it', () => {
    const onLeave = vi.fn();
    const onSendChat = vi.fn(() => true);
    const onGoTo = vi.fn();
    renderRoom({
      room: 'abc123',
      status: { connection: 'connected', room: 'abc123', peers: [{ id: 'u2', name: 'Bo' }, { id: 'u3', name: 'Cy' }], error: null },
      name: 'Ada',
      onJoin: vi.fn(),
      onCreate: vi.fn(),
      onLeave,
      onCopyLink: vi.fn(async () => true),
      chat: [{ id: 'u2', name: 'Bo', text: 'ready when you are', at: 1 }],
      onSendChat,
      onGoTo,
    });
    expect(screen.getByText('2 other players')).toBeInTheDocument();
    expect(screen.getAllByText('Bo').length).toBeGreaterThan(0);
    expect(screen.getByText('ready when you are')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Go to Bo' }));
    expect(onGoTo).toHaveBeenCalledWith('u2');
    const chat = screen.getByLabelText('Chat message');
    fireEvent.change(chat, { target: { value: 'on my way' } });
    fireEvent.submit(chat.closest('form') as HTMLFormElement);
    expect(onSendChat).toHaveBeenCalledWith('on my way');
    expect(chat).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Leave room' }));
    expect(onLeave).toHaveBeenCalled();
  });
});
