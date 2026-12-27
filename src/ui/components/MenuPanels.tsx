import { useRef, useState, type ReactNode } from 'react';
import type { PlayerMode } from '@/game/terminalVelocityRuntime';
import { PLAYER_FORMS } from '@/game/gameplayConfig';
import type { BlobControlScheme } from '@/game/player/playerInput';
import type { CharacterId } from '@/game/player/characterCatalog';
import type { SavedGame } from '@/game/saveGame';
import { CharacterPicker } from '@/ui/components/CharacterPicker';
import { Icon } from '@/ui/components/Icon';
import { SaveSlots } from '@/ui/components/SaveSlots';
import { useDialogFocus } from '@/ui/hooks/useDialogFocus';

/** A small panel one of the menu's buttons opens, where the menu itself stands. */
export function MenuPanel({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLElement>(null);
  useDialogFocus(panelRef, onClose);
  return (
    <section ref={panelRef} className="game-menu" data-game-panel tabIndex={-1} role="dialog" aria-label={title}>
      <div className="game-menu-title">
        <h2>{title}</h2>
        <button type="button" onClick={onClose} aria-label={`Close ${title.toLowerCase()}`}><Icon name="close" size={16} /></button>
      </div>
      {children}
    </section>
  );
}

export function CharacterPanel({ mode, character, onCharacter, onToggleBlobForm, blobControlScheme, onToggleBlobControlScheme, onClose }: {
  mode: PlayerMode;
  /** The body the walker wears (characterCatalog.ts), and its choice. */
  character: CharacterId;
  onCharacter: (character: CharacterId) => void;
  onToggleBlobForm: () => void;
  blobControlScheme: BlobControlScheme;
  onToggleBlobControlScheme: () => void;
  onClose: () => void;
}) {
  return (
    <MenuPanel title="Character" onClose={onClose}>
      {PLAYER_FORMS.blob && (mode === 'foot' || mode === 'blob') ? (
        <button type="button" className="game-menu-item" onClick={onToggleBlobForm}>
          <Icon name="blob" size={15} />
          <span className="game-menu-label">{mode === 'blob' ? 'Back to normal' : 'Become blob'}</span>
          <kbd>G</kbd>
        </button>
      ) : null}
      {mode === 'blob' ? (
        <button type="button" className="game-menu-item" onClick={onToggleBlobControlScheme}>
          <Icon name="sliders" size={15} />
          <span className="game-menu-label">Controls: {blobControlScheme === 'blobby' ? 'blobby' : 'direct'}</span>
          <kbd>V</kbd>
        </button>
      ) : null}
      <CharacterPicker value={character} onChoose={onCharacter} others />
    </MenuPanel>
  );
}

export function SavesPanel({ slots, onSave, onLoad, autosave, onLoadAutosave, onClose }: {
  slots: ReadonlyArray<SavedGame | null>;
  /** Whether the save was written. */
  onSave: (slot: number) => boolean;
  onLoad: (slot: number) => void;
  autosave: SavedGame | null;
  onLoadAutosave: () => void;
  onClose: () => void;
}) {
  // Here rather than in App, so "saved just now" lasts as long as the panel it was saved
  // from, and the next opening shows the time instead.
  const [justSaved, setJustSaved] = useState<number | null>(null);
  return (
    <MenuPanel title="Save & load" onClose={onClose}>
      <SaveSlots
        slots={slots}
        onSave={(slot) => { if (onSave(slot)) setJustSaved(slot); }}
        onLoad={onLoad}
        justSaved={justSaved}
        autosave={autosave}
        onLoadAutosave={onLoadAutosave}
      />
    </MenuPanel>
  );
}
