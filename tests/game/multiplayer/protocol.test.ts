import { describe, expect, it } from 'vitest';
import {
  MAX_CHAT_LENGTH,
  MAX_HIT_DAMAGE,
  MAX_HITS_PER_STATE,
  MAX_NAME_LENGTH,
  MAX_SEATS,
  STATE_EVENT,
  CHAT_EVENT,
  channelNameFor,
  cleanChat,
  encodeState,
  normalizeRoom,
  parseChatPayload,
  parseState,
  parseStatePayload,
  vehicleTarget,
  VEHICLE_TARGET,
  type PeerState,
} from '@/game/multiplayer/protocol';

/**
 * The wire protocol anyone in a room can speak to. These are the guards that keep a
 * hand-crafted event from putting a NaN, an out-of-range coordinate or an unclamped
 * damage claim into another player's scene (protocol.ts header).
 */

const walker: PeerState = {
  lng: 18.176857, lat: 59.309383, y: 12.345, h: 0.123456, m: 'walking', k: null,
};

describe('room codes', () => {
  it('normalizes case and surrounding whitespace', () => {
    expect(normalizeRoom('  Nacka-Run ')).toBe('nacka-run');
  });

  it('accepts digits and hyphens, 1..32 chars', () => {
    expect(normalizeRoom('a')).toBe('a');
    expect(normalizeRoom('x'.repeat(32))).toHaveLength(32);
    expect(normalizeRoom('room-42')).toBe('room-42');
  });

  it('rejects anything the signing endpoint would not accept', () => {
    expect(normalizeRoom('')).toBeNull();
    expect(normalizeRoom('   ')).toBeNull();
    expect(normalizeRoom('x'.repeat(33))).toBeNull();
    expect(normalizeRoom('has space')).toBeNull();
    expect(normalizeRoom('under_score')).toBeNull();
    expect(normalizeRoom('åäö')).toBeNull();
    expect(normalizeRoom(null)).toBeNull();
    expect(normalizeRoom(undefined)).toBeNull();
    expect(normalizeRoom(42 as unknown as string)).toBeNull();
  });

  it('names the channel of a room', () => {
    expect(channelNameFor('nacka')).toBe('presence-tv-nacka');
  });

  it('names the client events Apinator requires', () => {
    expect(STATE_EVENT).toBe('client-state');
    expect(CHAT_EVENT).toBe('client-chat');
  });

  it('caps names and chat at the documented lengths', () => {
    expect(MAX_NAME_LENGTH).toBe(20);
    expect(MAX_CHAT_LENGTH).toBe(140);
    expect(cleanChat('a'.repeat(500))).toHaveLength(MAX_CHAT_LENGTH);
  });
});

describe('cleanChat', () => {
  it('collapses whitespace and strips control characters', () => {
    expect(cleanChat('  hello\t\n  world  ')).toBe('hello world');
    expect(cleanChat('a\u0000b\u007fc')).toBe('a b c');
  });

  it('returns null for nothing-left and non-strings', () => {
    expect(cleanChat('   ')).toBeNull();
    expect(cleanChat('')).toBeNull();
    expect(cleanChat(null)).toBeNull();
    expect(cleanChat(7)).toBeNull();
    expect(cleanChat({})).toBeNull();
  });
});

describe('parseState', () => {
  it('accepts a well-formed walker frame', () => {
    expect(parseState(walker)).toMatchObject(walker);
  });

  it('rejects out-of-range and non-finite positions rather than poisoning matrices', () => {
    expect(parseState({ ...walker, lng: 181 })).toBeNull();
    expect(parseState({ ...walker, lat: -91 })).toBeNull();
    expect(parseState({ ...walker, lng: Number.NaN })).toBeNull();
    expect(parseState({ ...walker, y: 25_000 })).toBeNull();
    expect(parseState({ ...walker, h: Infinity })).toBeNull();
    expect(parseState(null)).toBeNull();
    expect(parseState('state')).toBeNull();
    expect(parseState({})).toBeNull();
  });

  it('rejects a bad mode or vehicle kind but tolerates an absent one', () => {
    expect(parseState({ ...walker, m: 'WALKING' })).toBeNull();
    expect(parseState({ ...walker, m: 'a'.repeat(13) })).toBeNull();
    expect(parseState({ ...walker, m: 3 })).toBeNull();
    expect(parseState({ ...walker, k: 'Sedan!' })).toBeNull();
    expect(parseState({ ...walker, k: undefined })).toMatchObject({ k: null });
    expect(parseState({ ...walker, m: 'vehicle', k: 'traffic' })).toMatchObject({ k: 'traffic' });
  });

  it('keeps pitch/roll only inside the sane band, drops them otherwise', () => {
    expect(parseState({ ...walker, p: 0.3, l: -0.2 })).toMatchObject({ p: 0.3, l: -0.2 });
    const wild = parseState({ ...walker, p: 9, l: 'x' });
    expect(wild?.p).toBeUndefined();
    expect(wild?.l).toBeUndefined();
  });

  it('keeps a traffic variant only as a small integer', () => {
    expect(parseState({ ...walker, v: 3 })?.v).toBe(3);
    expect(parseState({ ...walker, v: 256 })?.v).toBeUndefined();
    expect(parseState({ ...walker, v: 1.5 })?.v).toBeUndefined();
    expect(parseState({ ...walker, v: -1 })?.v).toBeUndefined();
  });

  it('validates a parked vehicle and drops a malformed one', () => {
    const parked = { k: 'traffic', v: 1, lng: 18.1, lat: 59.3, y: 3, h: 0.5, p: 0, l: 0 };
    expect(parseState({ ...walker, c: parked })?.c).toEqual(parked);
    expect(parseState({ ...walker, c: { ...parked, lng: 999 } })?.c).toBeUndefined();
    expect(parseState({ ...walker, c: { ...parked, k: 'Bad' } })?.c).toBeUndefined();
    expect(parseState({ ...walker, c: 'parked' })?.c).toBeUndefined();
  });

  it('validates a seat claim against the largest vehicle', () => {
    expect(parseState({ ...walker, s: { o: 'driver-1', i: 0 } })?.s).toEqual({ o: 'driver-1', i: 0 });
    expect(parseState({ ...walker, s: { o: 'driver-1', i: MAX_SEATS - 1 } })?.s).toBeDefined();
    expect(parseState({ ...walker, s: { o: 'driver-1', i: MAX_SEATS } })?.s).toBeUndefined();
    expect(parseState({ ...walker, s: { o: 'bad id!', i: 0 } })?.s).toBeUndefined();
    expect(parseState({ ...walker, s: { o: 'driver-1', i: -1 } })?.s).toBeUndefined();
  });

  it('clamps hit damage, caps hits per frame, and drops malformed hits', () => {
    const state = parseState({
      ...walker,
      x: [
        { t: 'victim', a: 10_000, w: 'rifle', n: 3 },
        { t: 'victim', a: -5, w: 'rifle', n: 4 },
        { t: 'bad target!', a: 5, w: 'rifle', n: 5 },
        { t: 'victim', a: 5, w: 'Rifle', n: 6 },
        { t: vehicleTarget('victim'), a: 20, w: 'pistol', n: 7 },
      ],
    });
    // Only the first MAX_HITS_PER_STATE entries are even considered; the vehicle hit
    // is 5th, so it is sliced away before validation (protocol.ts parseHits).
    expect(state?.x).toEqual([{ t: 'victim', a: MAX_HIT_DAMAGE, w: 'rifle', n: 3 }]);
    expect(state?.x?.length).toBeLessThanOrEqual(MAX_HITS_PER_STATE);
  });

  it('accepts a vehicle-targeted hit inside the slice', () => {
    const state = parseState({ ...walker, x: [{ t: vehicleTarget('p1'), a: 12, w: 'smg', n: 0 }] });
    expect(state?.x).toEqual([{ t: `p1${VEHICLE_TARGET}`, a: 12, w: 'smg', n: 0 }]);
  });

  it('rejects zero/negative damage and non-integer hit counts', () => {
    expect(parseState({ ...walker, x: [{ t: 'v', a: 0, w: 'rifle', n: 1 }] })?.x).toBeUndefined();
    expect(parseState({ ...walker, x: [{ t: 'v', a: 5, w: 'rifle', n: 1.5 }] })?.x).toBeUndefined();
    expect(parseState({ ...walker, x: [{ t: 'v', a: 5, w: 'rifle', n: -1 }] })?.x).toBeUndefined();
  });
});

describe('encodeState / parseStatePayload round-trip', () => {
  it('rounds to centimetre/milli precision and omits empty optional parts', () => {
    const payload = encodeState('me', walker);
    expect(payload.u).toBe('me');
    expect(payload.s.lng).toBeCloseTo(18.176857, 6);
    expect(payload.s.y).toBeCloseTo(12.35, 6);
    expect(payload.s.h).toBeCloseTo(0.123, 6);
    expect('p' in payload.s).toBe(false);
    expect('c' in payload.s).toBe(false);
    expect('x' in payload.s).toBe(false);
    expect(parseStatePayload(payload)).toEqual({ id: 'me', state: payload.s });
  });

  it('carries pitch/roll, variant, parked vehicle, seat and hits when present', () => {
    const driving: PeerState = {
      ...walker, m: 'vehicle', k: 'airplane', p: 0.25, l: -0.1, v: 2,
      c: { k: 'traffic', v: null, lng: 18.1, lat: 59.3, y: 2, h: 1, p: 0, l: 0 },
      s: { o: 'driver', i: 1 },
      x: [{ t: 'v', a: 7.77, w: 'rifle', n: 2 }],
    };
    const payload = encodeState('me', driving);
    expect(payload.s.p).toBeCloseTo(0.25, 6);
    expect(payload.s.l).toBeCloseTo(-0.1, 6);
    expect(payload.s.v).toBe(2);
    expect(payload.s.c?.k).toBe('traffic');
    expect(payload.s.s).toEqual({ o: 'driver', i: 1 });
    expect(payload.s.x?.[0].a).toBeCloseTo(7.8, 6);
    expect(parseStatePayload(payload)?.id).toBe('me');
  });

  it('omits pitch/roll when both are exactly zero, keeps them when only one is', () => {
    const flat = encodeState('me', { ...walker, p: 0, l: 0 });
    expect('p' in flat.s).toBe(false);
    const rolled = encodeState('me', { ...walker, p: 0, l: 0.2 });
    expect(rolled.s.p).toBe(0);
    expect(rolled.s.l).toBeCloseTo(0.2, 6);
  });

  it('rejects a payload with no usable id or state', () => {
    expect(parseStatePayload(null)).toBeNull();
    expect(parseStatePayload({ s: walker })).toBeNull();
    expect(parseStatePayload({ u: 'me', s: { lng: 999 } })).toBeNull();
  });
});

describe('the body a state says its sender wears', () => {
  it('goes over the wire, and one this build does not have is dropped', () => {
    const sent = encodeState('me', { lng: 18, lat: 59, y: 0, h: 0, m: 'foot', k: null, b: 'signe' });
    expect(parseStatePayload(JSON.parse(JSON.stringify(sent)))?.state.b).toBe('signe');
    expect(parseState({ ...sent.s, b: 'astronaut' })).not.toHaveProperty('b');
    expect(parseState({ ...sent.s, b: undefined })).not.toHaveProperty('b');
  });
});

describe('chat payloads', () => {
  it('parses a cleaned line with its sender', () => {
    expect(parseChatPayload({ u: 'me', t: '  hi   there ' })).toEqual({ id: 'me', text: 'hi there' });
  });

  it('rejects empty text and missing sender', () => {
    expect(parseChatPayload({ u: 'me', t: '   ' })).toBeNull();
    expect(parseChatPayload({ t: 'hi' })).toBeNull();
    expect(parseChatPayload(null)).toBeNull();
  });
});
