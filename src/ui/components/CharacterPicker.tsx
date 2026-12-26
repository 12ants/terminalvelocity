import { CHARACTERS, MAIN_CHARACTER_IDS, OTHER_CHARACTER_IDS, type CharacterId } from '@/game/player/characterCatalog';

function Row({ ids, label, value, onChoose }: {
  ids: readonly CharacterId[]; label: string; value: CharacterId; onChoose: (id: CharacterId) => void;
}) {
  return (
    <div className="character-row" role="group" aria-label={label}>
      {ids.map((id) => (
        <button key={id} type="button" className="character-card" aria-pressed={value === id} onClick={() => onChoose(id)}>
          {/* The name is under it, so the picture says nothing more to a screen reader. */}
          <img src={CHARACTERS[id].picture} alt="" width={240} height={440} draggable={false} />
          <span>{CHARACTERS[id].label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * Every body the player can wear (characterCatalog.ts), by picture: the main characters, and
 * the other looks under them when `others` asks for those. The title screen and the game menu
 * both choose with it.
 */
export function CharacterPicker({ value, onChoose, others }: {
  value: CharacterId; onChoose: (id: CharacterId) => void; others: boolean;
}) {
  const { about } = CHARACTERS[value];
  return (
    <div className="character-picker">
      <Row ids={MAIN_CHARACTER_IDS} label="Main characters" value={value} onChoose={onChoose} />
      {/* Kept, empty, for a look with no line of its own, so the rows do not jump. */}
      <p className="character-about" aria-live="polite">{about ?? CHARACTERS[value].label}</p>
      {others ? <Row ids={OTHER_CHARACTER_IDS} label="Other looks" value={value} onChoose={onChoose} /> : null}
    </div>
  );
}
