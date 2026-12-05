/**
 * What players say to each other over Apinator (src/game/multiplayer/multiplayerClient.ts).
 *
 * A room is one presence channel, `presence-tv-<room>`: Apinator tracks who is in it, and
 * every player's state goes out as a `client-state` client event, which only private and
 * presence channels may send.
 *
 * Positions travel as lng/lat, not local metres: every page measures from its own
 * WORLD_ORIGIN (worldOrigin.ts), and two players in the same room can have booted onto
 * different ones.
 */

/** One player's body as the others need it to draw them. Short keys: this goes out several
 * times a second to every peer in the room. */
export interface PeerState {
  lng: number;
  lat: number;
  /** Height of the body's origin, metres, in the shared elevation frame. */
  y: number;
  /** Heading, radians, forward = (sin h, 0, cos h): `bodyHeading`'s convention. */
  h: number;
  /** PlayerMode. Kept a string on the wire so a newer client's mode does not break an
   * older one; the avatar falls back to the walker for one it does not know. */
  m: string;
  /** The spawned vehicle's kind in mode 'vehicle', else null. */
  k: string | null;
}

export interface PeerInfo {
  /** The presence member's user id: random per page load, so a reload is a new player. */
  id: string;
  name: string;
}

/** Client events must start with `client-` or Apinator refuses them. */
export const STATE_EVENT = 'client-state';
export const CHAT_EVENT = 'client-chat';
export const MAX_CHAT_LENGTH = 140;
const CHANNEL_PREFIX = 'presence-tv-';
const ROOM_PATTERN = /^[a-z0-9-]{1,32}$/;
export const MAX_NAME_LENGTH = 20;

/** The room code as the signing endpoint will accept it, or null. */
export function normalizeRoom(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const room = value.trim().toLowerCase();
  return ROOM_PATTERN.test(room) ? room : null;
}

export function channelNameFor(room: string): string {
  return `${CHANNEL_PREFIX}${room}`;
}

/** The room a channel name stands for, or null for a channel that is not one of ours. */
export function roomOfChannel(channel: string): string | null {
  return channel.startsWith(CHANNEL_PREFIX) ? normalizeRoom(channel.slice(CHANNEL_PREFIX.length)) : null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** A state off the wire, checked: anyone in the room can send one, and a malformed number
 * would otherwise end up as a NaN in a matrix in the scene. */
export function parseState(value: unknown): PeerState | null {
  if (!value || typeof value !== 'object') return null;
  const { lng, lat, y, h, m, k } = value as Record<string, unknown>;
  if (!isFiniteNumber(lng) || Math.abs(lng) > 180 || !isFiniteNumber(lat) || Math.abs(lat) > 90) return null;
  if (!isFiniteNumber(y) || Math.abs(y) > 20_000 || !isFiniteNumber(h) || Math.abs(h) > 10) return null;
  if (typeof m !== 'string' || !/^[a-z]{1,12}$/.test(m)) return null;
  if (k != null && (typeof k !== 'string' || !/^[a-z]{1,12}$/.test(k))) return null;
  return { lng, lat, y, h, m, k: typeof k === 'string' ? k : null };
}

/** The payload of a state event: the sender's id rides along because the SDK hands a
 * handler only the data, not who sent it. It is a label, not a credential. */
export interface StatePayload {
  u: string;
  s: PeerState;
}

export function parseStatePayload(value: unknown): { id: string; state: PeerState } | null {
  if (!value || typeof value !== 'object') return null;
  const { u, s } = value as Record<string, unknown>;
  const state = parseState(s);
  return typeof u === 'string' && state ? { id: u, state } : null;
}

/** Rounded to what is worth sending: 1e-7 degrees is about a centimetre. */
export function encodeState(userId: string, state: PeerState): StatePayload {
  return {
    u: userId,
    s: {
      lng: Math.round(state.lng * 1e7) / 1e7,
      lat: Math.round(state.lat * 1e7) / 1e7,
      y: Math.round(state.y * 100) / 100,
      h: Math.round(state.h * 1000) / 1000,
      m: state.m,
      k: state.k,
    },
  };
}

/** What a chat event carries: the sender's id (a label, as in StatePayload) and the line. */
export interface ChatPayload {
  u: string;
  t: string;
}

/** One line of chat with control characters and runs of whitespace taken out, cut to
 * MAX_CHAT_LENGTH; null when nothing is left. Applied on both ends: anyone in the room can
 * send an event, and the text ends up in the HUD. */
export function cleanChat(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CHAT_LENGTH);
  return text || null;
}

export function parseChatPayload(value: unknown): { id: string; text: string } | null {
  if (!value || typeof value !== 'object') return null;
  const { u, t } = value as Record<string, unknown>;
  const text = cleanChat(t);
  return typeof u === 'string' && text ? { id: u, text } : null;
}
