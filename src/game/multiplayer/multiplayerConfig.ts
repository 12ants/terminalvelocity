/**
 * Which Apinator app to use, which room to join, and what to be called: the page's half of a
 * multiplayer session, read from the URL, the build and localStorage.
 */
import { normalizeRoom } from './protocol';

const NAME_KEY = 'terminalvelocity.multiplayer.name';
const MAX_NAME_LENGTH = 20;

/**
 * An Apinator app key is the public half of its credentials (it ships in every page that
 * connects), so it lives here as a default, with the build's `VITE_APINATOR_APP_KEY` taking
 * over for another app. The secret never appears in the client: it signs room joins on the
 * server, in api/realtime/auth.ts.
 */
export const DEFAULT_APINATOR_APP_KEY = 'app_8ab6511499723ba27537e1adf63b181d4d4bfc3a';
export const DEFAULT_APINATOR_CLUSTER = 'eu';
export const AUTH_ENDPOINT = '/api/realtime/auth';

export function apinatorConfig(env: { VITE_APINATOR_APP_KEY?: string; VITE_APINATOR_CLUSTER?: string }) {
  return {
    appKey: env.VITE_APINATOR_APP_KEY?.trim() || DEFAULT_APINATOR_APP_KEY,
    cluster: env.VITE_APINATOR_CLUSTER?.trim() || DEFAULT_APINATOR_CLUSTER,
    authEndpoint: AUTH_ENDPOINT,
  };
}

/** A player id for this page load. Not stored: a reload is a new player, and two tabs of
 * one browser must not be the same one. */
export function randomUserId(random: () => number = Math.random): string {
  let id = '';
  for (let i = 0; i < 12; i++) id += Math.floor(random() * 36).toString(36);
  return id;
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
