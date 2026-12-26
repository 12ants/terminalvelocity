import { useState, type ReactNode } from 'react';
import type { CameraMode, PlayerMode } from '@/game/terminalVelocityRuntime';
import { PLAYER_FORMS } from '@/game/gameplayConfig';
import { CAMERA_LABELS, CAMERA_MODES } from '@/game/camera/cameraModes';
import type { BlobControlScheme } from '@/game/player/playerInput';
import { CHARACTER_IDS, CHARACTERS, type CharacterId } from '@/game/player/characterCatalog';
import { Icon, type IconName } from '@/ui/components/Icon';
import { RadioPanel, type RadioControls } from '@/ui/components/RadioPanel';
import { SaveSlots } from '@/ui/components/SaveSlots';
import type { SavedGame } from '@/game/saveGame';
import { QUICK_MENU_ENTRIES, type QuickMenuId } from '@/game/quickMenu';
import type { ChatMessage, MultiplayerStatus } from '@/game/multiplayer/multiplayerClient';
import { MultiplayerPanel } from '@/ui/components/MultiplayerPanel';

type Section = 'travel' | 'camera' | 'character' | 'multiplayer' | 'saves' | 'quick' | 'more';

interface GameMenuProps {
  radio: RadioControls;
  mode: PlayerMode;
  cameraMode: CameraMode;
  onCamera: (mode: CameraMode) => void;
  onMap: () => void;
  /** Opens the search for places of a type (LookForPanel.tsx). */
  onLookFor: () => void;
  onBus: () => void;
  /** Opens the auto drive planner, or stops auto drive while it is on. Absent where the
   * player is in nothing it can drive, which leaves the row out. */
  onAutoDrive?: () => void;
  autoDriveOn?: boolean;
  /** Aircraft fly a straight line rather than drive a road route, and the row says so. */
  flying?: boolean;
  onRandomPlace: () => void;
  /** Opens the garage (VehicleSpawnMenu.tsx), which lists every vehicle and removes them. */
  onVehicles: () => void;
  onToggleBlobForm: () => void;
  blobControlScheme: BlobControlScheme;
  onToggleBlobControlScheme: () => void;
  /** The body the walker wears (characterCatalog.ts), and its choice. */
  character: CharacterId;
  onCharacter: (character: CharacterId) => void;
  inspectorEnabled: boolean;
  onInspector: () => void;
  /** Absent until the phone has been found. */
  onPhone?: () => void;
  phoneUnread: number;
  saveSlots: ReadonlyArray<SavedGame | null>;
  /** Whether the save was written. */
  onSaveGame: (slot: number) => boolean;
  onLoadGame: (slot: number) => void;
  autosave: SavedGame | null;
  onLoadAutosave: () => void;
  /** The buttons kept on screen (QuickMenu.tsx), and switching one on or off. */
  quickMenu: readonly QuickMenuId[];
  onQuickMenu: (id: QuickMenuId, shown: boolean) => void;
  onSettings: () => void;
  /** Records a minute of play and gives a report on how fast it ran (SpeedTest.tsx). */
  onSpeedTest: () => void;
  /** Reloads into a speed test that drives itself (AutoSpeedTest.tsx). */
  onAutoSpeedTest: () => void;
  /** Absent outside dev mode. */
  onDevTools?: () => void;
  onRestart: () => void;
  /** The multiplayer room this page is in, its state, and the panel's actions. */
  multiplayer: {
    room: string | null;
    status: MultiplayerStatus | null;
    name: string;
    onJoin: (room: string, name: string) => void;
    onCreate: (name: string) => void;
    onLeave: () => void;
    onCopyLink: () => Promise<boolean>;
    chat: ReadonlyArray<ChatMessage>;
    onSendChat: (text: string) => boolean;
    onGoTo: (id: string) => void;
  };
}

/** A row that does one thing. */
function Item({ icon, label, onClick, pressed, hint }: {
  icon?: IconName; label: string; onClick: () => void; pressed?: boolean; hint?: ReactNode;
}) {
  return (
    <button type="button" className="game-menu-item" aria-pressed={pressed} onClick={onClick}>
      {icon ? <Icon name={icon} size={15} /> : <span className="game-menu-spacer" aria-hidden="true" />}
      <span className="game-menu-label">{label}</span>
      {hint}
    </button>
  );
}

/** One of the big buttons at the top: a symbol over a word. */
function Tile({ icon, label, name = label, onClick, pressed, children }: {
  icon: IconName; label: string; name?: string; onClick: () => void; pressed?: boolean; children?: ReactNode;
}) {
  return (
    <button type="button" className="game-menu-tile" aria-label={name} aria-pressed={pressed} onClick={onClick}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
      {children}
    </button>
  );
}

/**
 * The game menu, behind the button in the top-right corner: everything that is not a
 * control held in the hand. The things opened mid-ride are buttons at the top, one press
 * away; the rest is in sections that open one at a time, so the menu is a short list until
 * a section is asked for. What is set once and left (what shows on screen, sound, graphics)
 * is in the settings (SettingsPanel.tsx), not here. It is the touch screen's way to everything the
 * keyboard has a key for, and the desktop's way to everything without one.
 */
export function GameMenu(props: GameMenuProps) {
  const [open, setOpen] = useState<Section | null>(null);
  // Here rather than in App: the menu unmounts as it closes, so "saved just now" lasts as
  // long as the menu it was saved from, and the next opening shows the time instead.
  const [justSaved, setJustSaved] = useState<number | null>(null);
  const { mode } = props;

  const section = (key: Section, icon: IconName, label: string, body: ReactNode, badge?: ReactNode) => {
    const expanded = open === key;
    return (
      <div className="game-menu-section">
        <button
          type="button"
          className="game-menu-item game-menu-heading"
          aria-expanded={expanded}
          onClick={() => setOpen(expanded ? null : key)}
        >
          <Icon name={icon} size={15} />
          <span className="game-menu-label">{label}</span>
          {badge}
          <Icon name="chevron" size={13} className="game-menu-chevron" />
        </button>
        {expanded ? <div className="game-menu-nested" role="group" aria-label={label}>{body}</div> : null}
      </div>
    );
  };

  return (
    <nav className="game-menu" data-game-panel aria-label="Game menu">
      <div className="game-menu-tiles" role="group" aria-label="Quick actions">
        <Tile icon="map" label="Map" onClick={props.onMap} />
        <Tile icon="pin" label="Look for" onClick={props.onLookFor} />
        <Tile icon="car" label="Vehicles" onClick={props.onVehicles} />
        {props.onPhone ? (
          <Tile icon="phone" label="Phone" name={props.phoneUnread ? `Phone, ${props.phoneUnread} unread` : 'Phone'} onClick={props.onPhone}>
            {props.phoneUnread ? <span className="hud-badge" aria-hidden="true">{props.phoneUnread}</span> : null}
          </Tile>
        ) : null}
        <Tile icon="inspect" label="Inspect" name="Inspect world" pressed={props.inspectorEnabled} onClick={props.onInspector} />
      </div>
      {section('travel', 'bus', 'Travel', (
        <>
          <Item icon="bus" label={mode === 'bus' ? 'Get off the bus' : 'Bus route'} onClick={props.onBus} hint={<kbd>B</kbd>} />
          {props.onAutoDrive ? (
            <Item
              icon={props.flying ? 'helicopter' : 'gps'}
              label={props.autoDriveOn
                ? (props.flying ? 'Stop autopilot' : 'Stop auto drive')
                : (props.flying ? 'Autopilot…' : 'Auto drive…')}
              pressed={props.autoDriveOn ?? false}
              onClick={props.onAutoDrive}
              hint={<kbd>U</kbd>}
            />
          ) : null}
          <Item icon="dice" label="Random place" onClick={props.onRandomPlace} />
        </>
      ))}
      {section('camera', 'camera', 'Camera', (
        <>
          {CAMERA_MODES.map((value) => (
            <Item key={value} label={CAMERA_LABELS[value]} pressed={props.cameraMode === value} onClick={() => props.onCamera(value)} />
          ))}
        </>
      ))}
      {section('character', 'player', 'Character', (
        <>
          {PLAYER_FORMS.blob && (mode === 'foot' || mode === 'blob') ? (
            <Item icon="blob" label={mode === 'blob' ? 'Back to normal' : 'Become blob'} onClick={props.onToggleBlobForm} hint={<kbd>G</kbd>} />
          ) : null}
          {mode === 'blob' ? (
            <Item
              label={`Controls: ${props.blobControlScheme === 'blobby' ? 'blobby' : 'direct'}`}
              onClick={props.onToggleBlobControlScheme}
              hint={<kbd>V</kbd>}
            />
          ) : null}
          {CHARACTER_IDS.map((id) => (
            <Item key={id} label={CHARACTERS[id].label} pressed={props.character === id} onClick={() => props.onCharacter(id)} />
          ))}
        </>
      ))}
      {section('multiplayer', 'players', 'Multiplayer', <MultiplayerPanel {...props.multiplayer} />,
        props.multiplayer.room && props.multiplayer.status?.connection === 'connected'
          ? <span className="hud-badge" aria-label={`${props.multiplayer.status.peers.length + 1} in the room`}>{props.multiplayer.status.peers.length + 1}</span>
          : undefined)}
      {section('saves', 'save', 'Save & load', (
        <SaveSlots
          slots={props.saveSlots}
          onSave={(slot) => { if (props.onSaveGame(slot)) setJustSaved(slot); }}
          onLoad={props.onLoadGame}
          justSaved={justSaved}
          autosave={props.autosave}
          onLoadAutosave={props.onLoadAutosave}
        />
      ))}
      {/* At the top level rather than in a section: the one thing in here a player reaches
          for mid-ride. */}
      <RadioPanel {...props.radio} />
      {section('quick', 'grid', 'On-screen buttons', (
        <>
          <p className="game-menu-note">Switch on what you want one press away while you play.</p>
          {QUICK_MENU_ENTRIES.filter((entry) => !entry.needsPhone || props.onPhone).map(({ id, label, icon, when }) => (
            <label key={id} className="game-menu-item game-menu-switch">
              <Icon name={icon} size={15} />
              <span className="game-menu-label">
                {label}
                {when ? <small>{when}</small> : null}
              </span>
              <input
                type="checkbox"
                role="switch"
                aria-label={label}
                checked={props.quickMenu.includes(id)}
                onChange={(event) => props.onQuickMenu(id, event.target.checked)}
              />
            </label>
          ))}
        </>
      ))}
      <Item icon="settings" label="Settings" onClick={props.onSettings} />
      {/* Restarting is in here, two presses down, so a stray one on the way to Settings does
          not drop the session. */}
      {section('more', 'menu', 'More', (
        <>
          <Item icon="gauge" label="Speed test" onClick={props.onSpeedTest} />
          <Item icon="gauge" label="Automatic speed test" onClick={props.onAutoSpeedTest} />
          <p className="game-menu-note">The automatic one drives by itself for some minutes, posts what it measured and brings you back here.</p>
          {props.onDevTools ? <Item icon="code" label="Developer tools" onClick={props.onDevTools} /> : null}
          <Item icon="restart" label="Restart app" onClick={props.onRestart} />
        </>
      ))}
    </nav>
  );
}
