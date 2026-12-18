import { formatClock } from '@/game/formatClock';
import type { SavedGame } from '@/game/saveGame';

interface SaveSlotsProps {
  slots: ReadonlyArray<SavedGame | null>;
  /** Absent where saving makes no sense: on the start screen there is no game yet. */
  onSave?: (index: number) => void;
  onLoad: (index: number) => void;
  /** Which slot was just saved to, to say so on it. */
  justSaved?: number | null;
  /** The game's own save (saveGame.ts), listed first with a Load and no Save. Absent or
   * null, the row is left out rather than shown empty: there is nothing to do with it. */
  autosave?: SavedGame | null;
  onLoadAutosave?: () => void;
}

/** What a slot holds, in words: where, the game's clock, and when it was saved. */
function describeSlot(slot: SavedGame): string {
  const saved = new Date(slot.savedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
  return `${slot.area ?? 'Out in the city'} · ${formatClock(slot.timeOfDay)} · saved ${saved}`;
}

/**
 * The save slots as a list, one row each, with a Save and a Load, and the autosave above
 * them with a Load alone. Shared by the game menu
 * (both) and the start screen (load only), so a slot reads the same in both places.
 */
export function SaveSlots({ slots, onSave, onLoad, justSaved, autosave, onLoadAutosave }: SaveSlotsProps) {
  return (
    <ol className="save-slots">
      {autosave && onLoadAutosave ? (
        <li className="save-slot is-autosave">
          <span className="save-slot-name">Autosave</span>
          <span className="save-slot-detail">{describeSlot(autosave)}</span>
          <span className="save-slot-actions">
            <button type="button" aria-label="Load autosave" onClick={onLoadAutosave}>Load</button>
          </span>
        </li>
      ) : null}
      {slots.map((slot, index) => {
        const number = index + 1;
        return (
          <li key={number} className="save-slot">
            <span className="save-slot-name">Slot {number}</span>
            <span className="save-slot-detail">
              {justSaved === index ? 'Saved just now' : slot ? describeSlot(slot) : 'Empty'}
            </span>
            <span className="save-slot-actions">
              {onSave ? (
                <button type="button" aria-label={`Save to slot ${number}`} onClick={() => onSave(index)}>Save</button>
              ) : null}
              <button type="button" aria-label={`Load slot ${number}`} disabled={!slot} onClick={() => onLoad(index)}>Load</button>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
