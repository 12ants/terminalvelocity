import { describe, expect, it } from 'vitest';
import {
  apinatorConfig, cleanName, randomRoomCode, randomUserId, readPlayerName, roomFromSearch, withRoom, writePlayerName,
} from '@/game/multiplayer/multiplayerConfig';
import {
  channelNameFor, encodeState, normalizeRoom, parseState, parseStatePayload, roomOfChannel,
} from '@/game/multiplayer/protocol';

describe('multiplayer config', () => {
  it('uses the shipped Apinator app, unless the build names another', () => {
    expect(apinatorConfig({})).toEqual({
      appKey: 'app_8ab6511499723ba27537e1adf63b181d4d4bfc3a', cluster: 'eu', authEndpoint: '/api/realtime/auth',
    });
    expect(apinatorConfig({ VITE_APINATOR_APP_KEY: ' app_x ', VITE_APINATOR_CLUSTER: 'us' })).toMatchObject({ appKey: 'app_x', cluster: 'us' });
  });

  it('makes a user id the signing endpoint accepts', () => {
    for (let i = 0; i < 20; i++) expect(randomUserId()).toMatch(/^[a-z0-9]{12}$/);
  });

  it('reads a room from the link, and only one the relay would accept', () => {
    expect(roomFromSearch('?room=Friday')).toBe('friday');
    expect(roomFromSearch('?room=no%20spaces')).toBeNull();
    expect(roomFromSearch('?other=1')).toBeNull();
  });

  it('sets and clears the room on a link, keeping the rest', () => {
    expect(withRoom('https://g.example/?perf=1', 'abc')).toBe('https://g.example/?perf=1&room=abc');
    expect(withRoom('https://g.example/?room=abc&perf=1', null)).toBe('https://g.example/?perf=1');
  });

  it('makes room codes the relay accepts', () => {
    for (let i = 0; i < 20; i++) expect(normalizeRoom(randomRoomCode())).not.toBeNull();
  });

  it('cleans and stores the name', () => {
    expect(cleanName('  a\u0007b   c  ')).toBe('ab c');
    expect(cleanName('x'.repeat(40))).toHaveLength(20);
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } };
    writePlayerName(storage, ' Ada ');
    expect(readPlayerName(storage)).toBe('Ada');
    expect(readPlayerName(null)).toBe('');
  });
});

describe('multiplayer protocol', () => {
  it('rounds a state to what is worth sending, and tags it with the sender', () => {
    expect(encodeState('u1', { lng: 18.123456789, lat: 59.987654321, y: 1.23456, h: 0.123456, m: 'foot', k: null })).toEqual({
      u: 'u1', s: { lng: 18.1234568, lat: 59.9876543, y: 1.23, h: 0.123, m: 'foot', k: null },
    });
  });

  it('names a room channel and reads the room back', () => {
    expect(channelNameFor('abc-1')).toBe('presence-tv-abc-1');
    expect(roomOfChannel('presence-tv-abc-1')).toBe('abc-1');
    expect(roomOfChannel('presence-other')).toBeNull();
  });

  it('rejects what is not a state', () => {
    const ok = { lng: 18, lat: 59, y: 3, h: 1, m: 'foot', k: null };
    expect(parseState(ok)).toEqual(ok);
    expect(parseState({ ...ok, lat: 91 })).toBeNull();
    expect(parseState({ ...ok, y: Number.NaN })).toBeNull();
    expect(parseState({ ...ok, m: '<script>' })).toBeNull();
    expect(parseState({ ...ok, k: undefined })).toEqual(ok);
    expect(parseStatePayload({ u: 5, s: ok })).toBeNull();
    expect(parseStatePayload({ u: 'a', s: ok })).toEqual({ id: 'a', state: ok });
  });
});
