import { CHARACTER_IDS, CHARACTERS, type CharacterId } from '@/game/player/characterCatalog';

/**
 * Every body the player can wear (characterCatalog.ts), by picture. The title screen and the
 * game menu both choose with it.
 */
export function CharacterPicker({ value, onChoose }: { value: CharacterId; onChoose: (id: CharacterId) => void }) {
  return (
    <div className="character-picker">
      <div className="character-row" role="group" aria-label="Characters">
        {CHARACTER_IDS.map((id) => (
          <button key={id} type="button" className="character-card" aria-pressed={value === id} onClick={() => onChoose(id)}>
            {/* The name is under it, so the picture says nothing more to a screen reader. */}
            <img src={CHARACTERS[id].picture} alt="" width={240} height={440} draggable={false} />
            <span>{CHARACTERS[id].label}</span>
          </button>
        ))}
      </div>
      <p className="character-about" aria-live="polite">{CHARACTERS[value].about}</p>
    </div>
  );
}
