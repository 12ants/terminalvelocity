/**
 * Where the relay is, which room to join, and what to be called: the page's half of a
 * multiplayer session, read from the URL, the build and localStorage.
 */
import { normalizeRoom } from './protocol';

/** The port `pnpm mp:server` listens on unless PORT says otherwise. */
export const DEV_RELAY_PORT = 3001;
const NAME_KEY = 'terminalvelocity.multiplayer.name';
const MAX_NAME_LENGTH = 20;

/**
 * The relay's URL: the build's VITE_MULTIPLAYER_URL if it was given one, otherwise a relay
 * on the page's own host at DEV_RELAY_PORT, which is where `pnpm mp:server` is during
 * development (and lets a phone on the LAN join a dev server by its address). A production
 * build without the variable would try that too and fail to connect, which the HUD says.
 */
export function relayUrl(configured: string | undefined, location: Pick<Location, 'protocol' | 'hostname'>): string {
  if (configured && configured.trim()) return configured.trim();
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.hostname || '127.0.0.1'}:${DEV_RELAY_PORT}`;
}

/** The room a `?room=` link asks for, or null. */
export function roomFromSearch(search: string): string | null {
  return normalizeRoom(new URLSearchParams(search).get('room'));
}

/** `href` with `?room=` set to `room`, or taken off for null: the link to hand a friend,
 * and what the address bar is kept at while in a room. */
export function withRoom(href: string, room: string | null): string {
  const url = new URL(href);
  if (room) url.searchParams.set('room', room);
  else url.searchParams.delete('room');
  return url.toString();
}

/** A fresh room code: short enough to read out, random enough not to land in a stranger's. */
export function randomRoomCode(random: () => number = Math.random): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let code = '';
  for (let i = 0; i < 6; i++) code += alphabet[Math.floor(random() * alphabet.length)];
  return code;
}

export function cleanName(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
}

export function readPlayerName(storage: Pick<Storage, 'getItem'> | null): string {
  try {
    return cleanName(storage?.getItem(NAME_KEY) ?? '');
  } catch {
    return '';
  }
}

export function writePlayerName(storage: Pick<Storage, 'setItem'> | null, name: string): void {
  try {
    storage?.setItem(NAME_KEY, cleanName(name));
  } catch {
    // Private mode or a full quota: the name lasts the session instead.
  }
}
