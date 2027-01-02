/**
 * The bodies the walker can wear: the four main characters, chosen before NEW GAME and in the
 * game menu's Character section (CharacterPicker.tsx), kept in user settings and sent to the
 * others in a room.
 *
 * They are modelled and painted by scripts/build-main-characters.mjs from the numbers in
 * scripts/lib/mainCharacters.mjs, then baked by scripts/rig-characters.mjs onto the boxman's
 * skeleton (scripts/assets/boxman.glb): the same fourteen bones and the same 34 clips, so
 * boxmanModel.ts loads any of them and boxmanAnimation.ts drives them all alike.
 *
 * Each URL is spelled out in full rather than built from the id: Vite only bundles an
 * asset a `new URL(..., import.meta.url)` names as a literal.
 */

export const CHARACTER_IDS = ['maja', 'elias', 'signe', 'amir'] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export const DEFAULT_CHARACTER: CharacterId = 'maja';

export interface CharacterEntry {
  /** As the menu lists it. */
  label: string;
  /** Who they are, in a line. */
  about: string;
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
};

export function isCharacterId(value: unknown): value is CharacterId {
  return typeof value === 'string' && (CHARACTER_IDS as readonly string[]).includes(value);
}
