/**
 * The relay's wire format, client side. The relay (server/relay.mjs) holds the other half;
 * a change here is a change there, and PROTOCOL_VERSION goes up with it.
 *
 * Positions travel as lng/lat, not local metres: every page measures from its own
 * WORLD_ORIGIN (worldOrigin.ts), and two players in the same room can have booted onto
 * different ones.
 */

export const PROTOCOL_VERSION = 1;

/** One player's body as the others need it to draw them. Short keys: this goes out ten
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
  id: number;
  name: string;
}

export type ClientMessage =
  | { t: 'hello'; v: number; room: string; name: string }
  | { t: 'state'; s: PeerState };

export type ServerMessage =
  | { t: 'welcome'; v: number; id: number; room: string; peers: Array<PeerInfo & { s: PeerState | null }> }
  | { t: 'join'; id: number; name: string }
  | { t: 'leave'; id: number }
  | { t: 'state'; id: number; s: PeerState }
  | { t: 'error'; code: string };

const ROOM_PATTERN = /^[a-z0-9-]{1,32}$/;

/** The room code as the relay will accept it, or null. Same rule as the relay's. */
export function normalizeRoom(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const room = value.trim().toLowerCase();
  return ROOM_PATTERN.test(room) ? room : null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function parseState(value: unknown): PeerState | null {
  if (!value || typeof value !== 'object') return null;
  const { lng, lat, y, h, m, k } = value as Record<string, unknown>;
  if (!isFiniteNumber(lng) || !isFiniteNumber(lat) || !isFiniteNumber(y) || !isFiniteNumber(h)) return null;
  if (typeof m !== 'string') return null;
  return { lng, lat, y, h, m, k: typeof k === 'string' ? k : null };
}

function parsePeer(value: unknown): (PeerInfo & { s: PeerState | null }) | null {
  if (!value || typeof value !== 'object') return null;
  const { id, name, s } = value as Record<string, unknown>;
  if (!isFiniteNumber(id) || typeof name !== 'string') return null;
  return { id, name, s: s == null ? null : parseState(s) };
}

/**
 * A relay message, checked: the relay sanitises what it passes on, but a relay is a server
 * somebody else may run, and a malformed number would otherwise end up as a NaN in a
 * matrix in the scene.
 */
export function parseServerMessage(text: string): ServerMessage | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const message = raw as Record<string, unknown>;
  switch (message.t) {
    case 'welcome': {
      if (!isFiniteNumber(message.id) || typeof message.room !== 'string' || !Array.isArray(message.peers)) return null;
      const peers = message.peers.map(parsePeer).filter((peer) => peer !== null);
      return { t: 'welcome', v: isFiniteNumber(message.v) ? message.v : 0, id: message.id, room: message.room, peers };
    }
    case 'join':
      return isFiniteNumber(message.id) && typeof message.name === 'string'
        ? { t: 'join', id: message.id, name: message.name } : null;
    case 'leave':
      return isFiniteNumber(message.id) ? { t: 'leave', id: message.id } : null;
    case 'state': {
      const s = parseState(message.s);
      return isFiniteNumber(message.id) && s ? { t: 'state', id: message.id, s } : null;
    }
    case 'error':
      return typeof message.code === 'string' ? { t: 'error', code: message.code } : null;
    default:
      return null;
  }
}

/** Rounded to what is worth sending: 1e-7 degrees is about a centimetre. */
export function encodeState(state: PeerState): ClientMessage {
  return {
    t: 'state',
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
