/**
 * The bodies the walker can wear, chosen in the game menu (GameMenu.tsx's Player section)
 * and kept in user settings.
 *
 * Every one but the boxman is a model from src/assets/models/player baked onto the boxman's
 * own skeleton by scripts/rig-characters.mjs: the same fourteen bones and the same 34 clips,
 * so boxmanModel.ts loads any of them and boxmanAnimation.ts drives them all alike. The
 * originals stay beside them, unshipped (nothing imports them), as the bake's input.
 *
 * Each URL is spelled out in full rather than built from the id: Vite only bundles an
 * asset a `new URL(..., import.meta.url)` names as a literal.
 */

export const CHARACTER_IDS = ['boxman', 'diver', 'ps1-character', 'old-man', 'player-1', 'janitor', 'male-ps1', 'dude'] as const;

export type CharacterId = (typeof CHARACTER_IDS)[number];

export const DEFAULT_CHARACTER: CharacterId = 'diver';

export interface CharacterEntry {
  /** As the menu lists it. */
  label: string;
  url: string;
}

export const CHARACTERS: Record<CharacterId, CharacterEntry> = {
  boxman: { label: 'Boxman', url: new URL('../../assets/models/gta/boxman.glb', import.meta.url).href },
  diver: { label: 'Diver', url: new URL('../../assets/models/player/rigged/diver.glb', import.meta.url).href },
  'ps1-character': { label: 'Hoodie', url: new URL('../../assets/models/player/rigged/ps1-character.glb', import.meta.url).href },
  'old-man': { label: 'Old man', url: new URL('../../assets/models/player/rigged/old-man.glb', import.meta.url).href },
  'player-1': { label: 'Leather jacket', url: new URL('../../assets/models/player/rigged/player-1.glb', import.meta.url).href },
  janitor: { label: 'Janitor', url: new URL('../../assets/models/player/rigged/janitor.glb', import.meta.url).href },
  'male-ps1': { label: 'T-shirt', url: new URL('../../assets/models/player/rigged/male-ps1.glb', import.meta.url).href },
  dude: { label: 'Dude', url: new URL('../../assets/models/player/rigged/dude.glb', import.meta.url).href },
};

export function isCharacterId(value: unknown): value is CharacterId {
  return typeof value === 'string' && (CHARACTER_IDS as readonly string[]).includes(value);
}
