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

import { isCharacterId, type CharacterId } from '@/game/player/characterCatalog';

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
  /** Pitch and roll of the vehicle the body is in, radians. Absent on foot and for a
   * sender that predates them: a banking plane drawn with yaw alone looks wrong. */
  p?: number;
  l?: number;
  /** Which of the ambient cars' models (TRAFFIC_MODELS index) a 'traffic' ride is. */
  v?: number | null;
  /** The sender's own vehicle while it stands without them in it: it stays in the world
   * for everyone, rather than vanishing with its driver. */
  c?: ParkedVehicle | null;
  /** The seat the sender rides in as a passenger in someone else's vehicle. */
  s?: SeatClaim | null;
  /** Which body the sender wears (characterCatalog.ts). Absent for a sender that predates it;
   * one this build does not know is dropped, and the default is drawn. */
  b?: CharacterId;
  /** Hits the sender landed on other players since its last state. Carried on the state
   * frame, not sent as events of their own: client events share one rate budget. */
  x?: Hit[];
}

/** A vehicle and where it stands. `k`/`v` as on PeerState. */
export interface ParkedVehicle {
  k: string;
  v: number | null;
  lng: number;
  lat: number;
  y: number;
  h: number;
  p: number;
  l: number;
}

/** A seat of someone's vehicle: `o` is the driver's id, `i` the seat (0 is the driver's). */
export interface SeatClaim {
  o: string;
  i: number;
}

/** One landed shot or swing: `t` the player hit, `a` the damage in health points, `w` the
 * weapon, `n` a count that only goes up so a resent frame is not applied twice. A `t` of a
 * player's id with VEHICLE_TARGET after it is their vehicle, driven or parked, rather than
 * them. A suffix and not a field of its own: a build from before it reads only `t`, and
 * would have taken a hit on the car as a hit on the driver; this way its id check drops it. */
export interface Hit {
  t: string;
  a: number;
  w: string;
  n: number;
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

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;
const WEAPON_PATTERN = /^[a-z]{1,12}$/;
const TARGET_PATTERN = /^[A-Za-z0-9_-]{1,40}(:v)?$/;

/** What follows a player's id in a hit's `t` when the hit is on their vehicle. */
export const VEHICLE_TARGET = ':v';

/** The `t` of a hit on the vehicle of player `id`. */
export function vehicleTarget(id: string): string {
  return `${id}${VEHICLE_TARGET}`;
}
/** The most a single hit may claim, health points: a shotgun blast's eight pellets at
 * point-blank. Anyone in the room can send a hit, so the victim never takes more. */
export const MAX_HIT_DAMAGE = 90;
export const MAX_HITS_PER_STATE = 4;

function parseParked(value: unknown): ParkedVehicle | null {
  if (!value || typeof value !== 'object') return null;
  const { k, v, lng, lat, y, h, p, l } = value as Record<string, unknown>;
  if (typeof k !== 'string' || !/^[a-z]{1,12}$/.test(k)) return null;
  if (!isFiniteNumber(lng) || Math.abs(lng) > 180 || !isFiniteNumber(lat) || Math.abs(lat) > 90) return null;
  if (!isFiniteNumber(y) || Math.abs(y) > 20_000 || !isFiniteNumber(h) || Math.abs(h) > 10) return null;
  if (!isFiniteNumber(p) || Math.abs(p) > 4 || !isFiniteNumber(l) || Math.abs(l) > 4) return null;
  return { k, v: variantOf(v), lng, lat, y, h, p, l };
}

function variantOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 256 ? value : null;
}

function parseSeat(value: unknown): SeatClaim | null {
  if (!value || typeof value !== 'object') return null;
  const { o, i } = value as Record<string, unknown>;
  if (typeof o !== 'string' || !ID_PATTERN.test(o)) return null;
  if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= MAX_SEATS) return null;
  return { o, i };
}

function parseHits(value: unknown): Hit[] {
  if (!Array.isArray(value)) return [];
  const hits: Hit[] = [];
  for (const entry of value.slice(0, MAX_HITS_PER_STATE)) {
    if (!entry || typeof entry !== 'object') continue;
    const { t, a, w, n } = entry as Record<string, unknown>;
    if (typeof t !== 'string' || !TARGET_PATTERN.test(t) || typeof w !== 'string' || !WEAPON_PATTERN.test(w)) continue;
    if (!isFiniteNumber(a) || a <= 0 || !isFiniteNumber(n) || !Number.isInteger(n) || n < 0) continue;
    hits.push({ t, a: Math.min(a, MAX_HIT_DAMAGE), w, n });
  }
  return hits;
}

/** The most seats any vehicle has: the SL bus. A claim past it is malformed. */
export const MAX_SEATS = 12;

/** A state off the wire, checked: anyone in the room can send one, and a malformed number
 * would otherwise end up as a NaN in a matrix in the scene. */
export function parseState(value: unknown): PeerState | null {
  if (!value || typeof value !== 'object') return null;
  const { lng, lat, y, h, m, k, p, l, v, c, s, x, b } = value as Record<string, unknown>;
  if (!isFiniteNumber(lng) || Math.abs(lng) > 180 || !isFiniteNumber(lat) || Math.abs(lat) > 90) return null;
  if (!isFiniteNumber(y) || Math.abs(y) > 20_000 || !isFiniteNumber(h) || Math.abs(h) > 10) return null;
  if (typeof m !== 'string' || !/^[a-z]{1,12}$/.test(m)) return null;
  if (k != null && (typeof k !== 'string' || !/^[a-z]{1,12}$/.test(k))) return null;
  const state: PeerState = { lng, lat, y, h, m, k: typeof k === 'string' ? k : null };
  if (isFiniteNumber(p) && Math.abs(p) <= 4) state.p = p;
  if (isFiniteNumber(l) && Math.abs(l) <= 4) state.l = l;
  const variant = variantOf(v);
  if (variant !== null) state.v = variant;
  const parked = parseParked(c);
  if (parked) state.c = parked;
  const seat = parseSeat(s);
  if (seat) state.s = seat;
  if (isCharacterId(b)) state.b = b;
  const hits = parseHits(x);
  if (hits.length) state.x = hits;
  return state;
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

const round = (value: number, places: number): number => Math.round(value * places) / places;

/** Rounded to what is worth sending: 1e-7 degrees is about a centimetre. Optional parts
 * are left off the wire when empty, so a walker's frame stays as small as it was. */
export function encodeState(userId: string, state: PeerState): StatePayload {
  const s: PeerState = {
    lng: round(state.lng, 1e7),
    lat: round(state.lat, 1e7),
    y: round(state.y, 100),
    h: round(state.h, 1000),
    m: state.m,
    k: state.k,
  };
  if (state.p !== undefined && (state.p !== 0 || state.l !== 0)) s.p = round(state.p, 1000);
  if (state.l !== undefined && (state.p !== 0 || state.l !== 0)) s.l = round(state.l, 1000);
  if (state.v != null) s.v = state.v;
  if (state.c) {
    s.c = {
      k: state.c.k, v: state.c.v, lng: round(state.c.lng, 1e7), lat: round(state.c.lat, 1e7),
      y: round(state.c.y, 100), h: round(state.c.h, 1000), p: round(state.c.p, 1000), l: round(state.c.l, 1000),
    };
  }
  if (state.s) s.s = { o: state.s.o, i: state.s.i };
  if (state.b) s.b = state.b;
  if (state.x?.length) s.x = state.x.map((hit) => ({ t: hit.t, a: round(hit.a, 10), w: hit.w, n: hit.n }));
  return { u: userId, s };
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
