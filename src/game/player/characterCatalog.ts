/**
 * The bodies the walker can wear, chosen before NEW GAME and in the game menu's Character
 * section (CharacterPicker.tsx), kept in user settings and sent to the others in a room.
 *
 * The first four are the main characters, people of the game's own: modelled and painted by
 * scripts/build-main-characters.mjs from the numbers in scripts/lib/mainCharacters.mjs. The
 * rest are other looks.
 *
 * Every one but the boxman is a model baked onto the boxman's
 * own skeleton by scripts/rig-characters.mjs: the same fourteen bones and the same 34 clips,
 * so boxmanModel.ts loads any of them and boxmanAnimation.ts drives them all alike.
 *
 * Each URL is spelled out in full rather than built from the id: Vite only bundles an
 * asset a `new URL(..., import.meta.url)` names as a literal.
 */

export const MAIN_CHARACTER_IDS = ['maja', 'elias', 'signe', 'amir'] as const;
export const OTHER_CHARACTER_IDS = ['boxman', 'diver', 'ps1-character', 'old-man', 'player-1', 'janitor', 'male-ps1', 'dude'] as const;
export const CHARACTER_IDS = [...MAIN_CHARACTER_IDS, ...OTHER_CHARACTER_IDS] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export const DEFAULT_CHARACTER: CharacterId = 'maja';

export interface CharacterEntry {
  /** As the menu lists it. */
  label: string;
  /** Who they are, in a line: the main characters only. */
  about?: string;
  url: string;
  /** Their picture, by scripts/photograph-characters.mjs. */
  picture: string;
}

export const CHARACTERS: Record<CharacterId, CharacterEntry> = {
  maja: {
    label: 'Maja',
    about: 'Bike courier. Knows every back street.',
    url: new URL('../../assets/models/player/rigged/maja.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/maja.webp', import.meta.url).href,
  },
  elias: {
    label: 'Elias',
    about: 'Mechanic, straight off the night shift.',
    url: new URL('../../assets/models/player/rigged/elias.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/elias.webp', import.meta.url).href,
  },
  signe: {
    label: 'Signe',
    about: 'Retired map maker. Has drawn this city twice.',
    url: new URL('../../assets/models/player/rigged/signe.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/signe.webp', import.meta.url).href,
  },
  amir: {
    label: 'Amir',
    about: 'Night radio host. The station went quiet.',
    url: new URL('../../assets/models/player/rigged/amir.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/amir.webp', import.meta.url).href,
  },
  boxman: {
    label: 'Boxman',
    url: new URL('../../assets/models/gta/boxman.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/boxman.webp', import.meta.url).href,
  },
  diver: {
    label: 'Diver',
    url: new URL('../../assets/models/player/rigged/diver.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/diver.webp', import.meta.url).href,
  },
  'ps1-character': {
    label: 'Hoodie',
    url: new URL('../../assets/models/player/rigged/ps1-character.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/ps1-character.webp', import.meta.url).href,
  },
  'old-man': {
    label: 'Old man',
    url: new URL('../../assets/models/player/rigged/old-man.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/old-man.webp', import.meta.url).href,
  },
  'player-1': {
    label: 'Leather jacket',
    url: new URL('../../assets/models/player/rigged/player-1.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/player-1.webp', import.meta.url).href,
  },
  janitor: {
    label: 'Janitor',
    url: new URL('../../assets/models/player/rigged/janitor.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/janitor.webp', import.meta.url).href,
  },
  'male-ps1': {
    label: 'T-shirt',
    url: new URL('../../assets/models/player/rigged/male-ps1.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/male-ps1.webp', import.meta.url).href,
  },
  dude: {
    label: 'Dude',
    url: new URL('../../assets/models/player/rigged/dude.glb', import.meta.url).href,
    picture: new URL('../../assets/images/characters/dude.webp', import.meta.url).href,
  },
};

export function isCharacterId(value: unknown): value is CharacterId {
  return typeof value === 'string' && (CHARACTER_IDS as readonly string[]).includes(value);
}

export function isMainCharacter(id: CharacterId): boolean {
  return (MAIN_CHARACTER_IDS as readonly string[]).includes(id);
}
