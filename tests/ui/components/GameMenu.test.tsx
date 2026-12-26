import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { GameMenu } from '@/ui/components/GameMenu';
import { CHARACTER_IDS, CHARACTERS } from '@/game/player/characterCatalog';

function renderMenu(overrides: Partial<Parameters<typeof GameMenu>[0]> = {}) {
  const props: Parameters<typeof GameMenu>[0] = {
    radio: {
      on: false, station: 'klaver', volume: 0.5, title: null,
      onPower: vi.fn(), onStation: vi.fn(), onVolume: vi.fn(), onNextTrack: vi.fn(),
    },
    mode: 'foot',
    cameraMode: 'chase',
    onCamera: vi.fn(),
    onMap: vi.fn(),
    onLookFor: vi.fn(),
    onBus: vi.fn(),
    onRandomPlace: vi.fn(),
    onVehicles: vi.fn(),
    onToggleBlobForm: vi.fn(),
    blobControlScheme: 'direct',
    onToggleBlobControlScheme: vi.fn(),
    character: 'boxman',
    onCharacter: vi.fn(),
    inspectorEnabled: false,
    onInspector: vi.fn(),
    phoneUnread: 0,
    saveSlots: [null, null, null],
    onSaveGame: vi.fn(() => true),
    onLoadGame: vi.fn(),
    autosave: null,
    onLoadAutosave: vi.fn(),
    quickMenu: ['inventory'],
    onQuickMenu: vi.fn(),
    onSettings: vi.fn(), onSpeedTest: vi.fn(), onAutoSpeedTest: vi.fn(),
    onRestart: vi.fn(),
    multiplayer: {
      room: null,
      status: null,
      name: '',
      onJoin: vi.fn(),
      onCreate: vi.fn(),
      onLeave: vi.fn(),
      onCopyLink: vi.fn(async () => true),
      chat: [],
      onSendChat: vi.fn(() => true),
      onGoTo: vi.fn(),
    },
    ...overrides,
  };
  render(<GameMenu {...props} />);
  return props;
}

describe('GameMenu character choice', () => {
  it('lists every character under Character, the worn one pressed', () => {
    renderMenu({ character: 'diver' });
    fireEvent.click(screen.getByRole('button', { name: 'Character' }));
    const list = screen.getByRole('group', { name: 'Character' });
    const buttons = within(list).getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual(CHARACTER_IDS.map((id) => CHARACTERS[id].label));
    for (const [index, id] of CHARACTER_IDS.entries()) {
      expect(buttons[index].getAttribute('aria-pressed')).toBe(String(id === 'diver'));
    }
  });

  it('asks for the character pressed', () => {
    const props = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: 'Character' }));
    fireEvent.click(within(screen.getByRole('group', { name: 'Character' })).getByRole('button', { name: 'Janitor' }));
    expect(props.onCharacter).toHaveBeenCalledWith('janitor');
  });
});

describe('GameMenu auto drive', () => {
  it('leaves the row out when there is nothing to drive', () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Travel/ }));
    expect(screen.queryByRole('button', { name: /auto drive|autopilot/i })).not.toBeInTheDocument();
  });

  it('opens the planner from Travel, and says Stop while it is on', () => {
    const onAutoDrive = vi.fn();
    renderMenu({ mode: 'car', onAutoDrive });
    fireEvent.click(screen.getByRole('button', { name: /Travel/ }));
    const row = screen.getByRole('button', { name: /Auto drive/ });
    expect(row).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(row);
    expect(onAutoDrive).toHaveBeenCalledTimes(1);
  });

  it('names it autopilot in an aircraft, and Stop while on', () => {
    renderMenu({ mode: 'vehicle', onAutoDrive: vi.fn(), autoDriveOn: true, flying: true });
    fireEvent.click(screen.getByRole('button', { name: /Travel/ }));
    expect(screen.getByRole('button', { name: /Stop autopilot/ })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('GameMenu saves', () => {
  const autosave = {
    savedAt: 1_700_000_000_000, area: 'Sickla', place: { lng: 18.12, lat: 59.3 }, timeOfDay: 17.5,
    story: { flags: [], fired: [], questLog: [] },
    stamina: { max: 100, collected: [], origin: { lng: 18.1, lat: 59.3 }, cellMeters: 1 },
    places: { origin: { lng: 18.1, lat: 59.3 }, places: {} }, inventory: [],
  } as unknown as NonNullable<Parameters<typeof GameMenu>[0]['autosave']>;

  it('leaves the autosave row out while there is none', () => {
    renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Save & load/ }));
    expect(screen.queryByRole('button', { name: 'Load autosave' })).toBeNull();
  });

  it('lists the autosave above the slots, to load and not to save into', () => {
    const props = renderMenu({ autosave });
    fireEvent.click(screen.getByRole('button', { name: /Save & load/ }));
    expect(screen.getByText('Autosave')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save to autosave/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Load autosave' }));
    expect(props.onLoadAutosave).toHaveBeenCalledTimes(1);
    expect(props.onLoadGame).not.toHaveBeenCalled();
  });
});

describe('GameMenu multiplayer', () => {
  it('joins the room typed in, under the name typed in', () => {
    const props = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Multiplayer/ }));
    const join = screen.getByRole('button', { name: 'Join room' });
    expect(join).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  Ada  ' } });
    fireEvent.change(screen.getByLabelText('Room code'), { target: { value: 'Friday-Night' } });
    fireEvent.click(join);
    expect(props.multiplayer.onJoin).toHaveBeenCalledWith('friday-night', 'Ada');
  });

  it('creates a room without a code', () => {
    const props = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: /Multiplayer/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Create a new room' }));
    expect(props.multiplayer.onCreate).toHaveBeenCalledWith('');
  });

  it('shows who is in the room and leaves it', () => {
    const onLeave = vi.fn();
    const onSendChat = vi.fn(() => true);
    const onGoTo = vi.fn();
    renderMenu({
      multiplayer: {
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
      },
    });
    // The heading counts the player too.
    const heading = screen.getByRole('button', { name: /Multiplayer/ });
    expect(within(heading).getByLabelText('3 in the room')).toBeInTheDocument();
    fireEvent.click(heading);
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

describe('GameMenu on-screen buttons', () => {
  it('switches each one on and off, and keeps the phone ones to itself until it is found', () => {
    const onQuickMenu = vi.fn();
    renderMenu({ onQuickMenu });
    fireEvent.click(screen.getByRole('button', { name: 'On-screen buttons' }));
    const section = screen.getByRole('group', { name: 'On-screen buttons' });
    expect(within(section).getByRole('switch', { name: 'Inventory' })).toBeChecked();
    fireEvent.click(within(section).getByRole('switch', { name: 'Inventory' }));
    expect(onQuickMenu).toHaveBeenLastCalledWith('inventory', false);
    fireEvent.click(within(section).getByRole('switch', { name: 'Map' }));
    expect(onQuickMenu).toHaveBeenLastCalledWith('map', true);
    expect(within(section).queryByRole('switch', { name: 'Flashlight' })).toBeNull();
  });
});
