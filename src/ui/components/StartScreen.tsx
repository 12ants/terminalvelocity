import { useState } from 'react';
import { CharacterPicker } from './CharacterPicker';
import { SaveSlots } from './SaveSlots';
import type { SavedGame } from '@/game/saveGame';
import { CHARACTERS, DEFAULT_CHARACTER, isMainCharacter, type CharacterId } from '@/game/player/characterCatalog';
import { normalizeRoom } from '@/game/multiplayer/protocol';
import { cleanName } from '@/game/multiplayer/multiplayerConfig';


const titleCase = (label: string) => label.charAt(0) + label.slice(1).toLowerCase();

function BackButton({ label = 'BACK', onClick }: { label?: string; onClick: () => void }) {
  return (
    <button type="button" className="start-choice is-compact is-quiet" aria-label={titleCase(label)} onClick={onClick}>
      <span className="start-choice-label">{label}</span>
    </button>
  );
}

type TitleView = 'main' | 'character' | 'load' | 'multiplayer' | 'multiplayer-character';

interface TitleScreenProps {
  /** Whether the world the game starts in is up. The MAP starts and a road trip wait for it;
   * LOAD GAME does not, since a load reloads the page, and neither does NEW GAME, which goes
   * black and waits by itself. */
  ready: boolean;
  /** The body the player wears, and its choice, made at once so its model loads meanwhile. */
  character: CharacterId;
  onCharacter: (character: CharacterId) => void;
  /** NEW GAME, once a character is chosen: any saved progress erased, and the bus intro. */
  onNewGame: () => void;
  /** The save slots, which LOAD GAME lists. */
  saveSlots: ReadonlyArray<SavedGame | null>;
  onLoadGame: (slot: number) => void;
  /** The autosave, which LOAD GAME lists above the slots. */
  autosave: SavedGame | null;
  onLoadAutosave: () => void;
  /** Opens the map, on Stockholm, to pick any place to start at. */
  onPickOnMap: () => void;
  onSettings: (trigger: HTMLElement) => void;
  /** MULTIPLAYER's road trip: a room (null for a new one) and the name to go by. The game
   * starts on foot at the start, with the room joined. */
  onRoadTrip: (room: string | null, name: string) => void;
  /** The saved name, and the room an invite link in the address bar asks for, if any. */
  playerName: string;
  inviteRoom: string | null;
}

/**
 * The title screen, the first thing in the game: NEW GAME starts the ride into town that is
 * the story's way in, and it is the only way in that plays the intro. It asks who to be
 * first, and nothing else, not even over saved progress: what it erases is the running story, which LOAD
 * GAME's slots are the way back to, and they are kept. LOAD GAME puts the
 * player back where a save was made, with what it held; MAP opens the map on Stockholm and starts anywhere
 * picked on it or from its preset places, on foot, at the wheel or in the air; SETTINGS is the
 * world, camera and quality panel.
 *
 * Each choice that starts the game is blurred as it is pressed, so Space or Enter
 * afterwards drives the game rather than pressing a button that is no longer there.
 */
export function TitleScreen({
  ready, character, onCharacter, onNewGame, saveSlots, onLoadGame, autosave, onLoadAutosave, onPickOnMap, onSettings,
  onRoadTrip, playerName, inviteRoom,
}: TitleScreenProps) {
  const [view, setView] = useState<TitleView>(inviteRoom ? 'multiplayer' : 'main');
  const [draftName, setDraftName] = useState(playerName);
  const [draftRoom, setDraftRoom] = useState(inviteRoom ?? '');
  const [others, setOthers] = useState(false);
  const roomCode = normalizeRoom(draftRoom);
  const loading = ready ? null : (
    <div className="start-loading-bar" role="progressbar" aria-label="Loading the city"><span /></div>
  );
  const openCharacters = (next: 'character' | 'multiplayer-character') => {
    setOthers(next === 'multiplayer-character' && !isMainCharacter(character));
    setView(next);
  };
  const hasSaves = autosave !== null || saveSlots.some(Boolean);

  if (view === 'load') {
    return (
      <nav className="start-screen is-title" aria-label="Load game">
        <p className="start-screen-heading">LOAD GAME</p>
        <SaveSlots slots={saveSlots} onLoad={onLoadGame} autosave={autosave} onLoadAutosave={onLoadAutosave} />
        <BackButton onClick={() => setView('main')} />
      </nav>
    );
  }

  if (view === 'character' || view === 'multiplayer-character') {
    const forRoom = view === 'multiplayer-character';
    return (
      <nav className="start-screen is-title is-characters" aria-label="Choose your character">
        <p className="start-screen-heading">CHOOSE YOUR CHARACTER</p>
        <CharacterPicker value={character} onChoose={onCharacter} others={others} />
        <div className="character-actions">
          <BackButton onClick={() => setView(forRoom ? 'multiplayer' : 'main')} />
          <button type="button" className="start-choice is-compact is-quiet" aria-expanded={others} aria-label="Other looks" onClick={() => setOthers(!others)}>
            <span className="start-choice-label">{others ? 'FEWER' : 'OTHERS'}</span>
          </button>
          <button
            type="button"
            className="start-choice is-compact is-primary"
            aria-label={forRoom ? 'Done' : 'Start game'}
            onClick={(event) => {
              event.currentTarget.blur();
              if (forRoom) setView('multiplayer');
              else onNewGame();
            }}
          >
            <span className="start-choice-label">{forRoom ? 'DONE' : 'START'}</span>
          </button>
        </div>
      </nav>
    );
  }

  if (view === 'multiplayer') {
    const name = cleanName(draftName);
    return (
      <>
      <nav className="start-screen is-title" aria-label="Multiplayer">
        <p className="start-screen-heading">ROAD TRIP</p>
        <label className="start-field">
          <span>Your name</span>
          <input value={draftName} maxLength={20} placeholder="Guest" autoComplete="nickname"
            onChange={(event) => setDraftName(event.target.value)} />
        </label>
        <label className="start-field">
          <span>Room code</span>
          <input value={draftRoom} maxLength={32} placeholder="from a friend, or leave empty" autoCapitalize="none"
            spellCheck={false} onChange={(event) => setDraftRoom(event.target.value)} />
        </label>
        <button type="button" className="start-choice" aria-label="Character" onClick={() => openCharacters('multiplayer-character')}>
          <span className="start-choice-label">CHARACTER</span>
          <span className="start-choice-detail">{CHARACTERS[character].label}</span>
        </button>
        <button
          type="button"
          className="start-choice is-primary"
          aria-label="Join road trip"
          disabled={!ready || !roomCode}
          onClick={(event) => {
            event.currentTarget.blur();
            onRoadTrip(roomCode, name);
          }}
        >
          <span className="start-choice-label">JOIN ROAD TRIP</span>
          <span className="start-choice-detail">{roomCode ? `get in and meet the others in ${roomCode}` : 'enter a room code first'}</span>
        </button>
        <button
          type="button"
          className="start-choice"
          aria-label="Host road trip"
          disabled={!ready}
          onClick={(event) => {
            event.currentTarget.blur();
            onRoadTrip(null, name);
          }}
        >
          <span className="start-choice-label">HOST A NEW ROAD TRIP</span>
          <span className="start-choice-detail">get a room code to share with friends</span>
        </button>
        <BackButton onClick={() => setView('main')} />
      </nav>
      {loading}
      </>
    );
  }

  return (
    <>
    <nav className="start-screen is-title" aria-label="Title">
      {/* The TERMINAL VELOCITY title is switched off for now. */}
      <button
        type="button"
        className="start-choice is-primary"
        aria-label="New game"
        onClick={(event) => {
          event.currentTarget.blur();
          // A new game is one of the main characters' unless another look is asked for: what
          // an older save wore would open on the row that is folded away.
          if (!isMainCharacter(character)) onCharacter(DEFAULT_CHARACTER);
          openCharacters('character');
        }}
      >
        <span className="start-choice-label">NEW GAME</span>
        <span className="start-choice-detail">ride the bus into town</span>
      </button>
      <button
        type="button"
        className="start-choice"
        aria-label="Load game"
        disabled={!hasSaves}
        onClick={() => setView('load')}
      >
        <span className="start-choice-label">LOAD GAME</span>
        <span className="start-choice-detail">{hasSaves ? 'where you saved, as you were' : 'no saved games yet'}</span>
      </button>
      <button type="button" className="start-choice" aria-label="Map" disabled={!ready} onClick={(event) => {
        event.currentTarget.blur();
        onPickOnMap();
      }}>
        <span className="start-choice-label">MAP</span>
        <span className="start-choice-detail">start anywhere: walk, drive or fly</span>
      </button>
      <button type="button" className="start-choice" aria-label="Multiplayer" onClick={() => setView('multiplayer')}>
        <span className="start-choice-label">MULTIPLAYER</span>
        <span className="start-choice-detail">{inviteRoom ? `join the road trip in ${inviteRoom}` : 'take a road trip with friends'}</span>
      </button>
      <button
        type="button"
        className="start-choice"
        aria-label="Settings"
        onClick={(event) => onSettings(event.currentTarget)}
      >
        <span className="start-choice-label">SETTINGS</span>
        <span className="start-choice-detail">world, camera, quality</span>
      </button>
      <p className="start-build">{__BUILD_TIME__}</p>
    </nav>
    {/* Outside the nav: its transform would make a fixed child sit relative to the menu. */}
    {loading}
    </>
  );
}
