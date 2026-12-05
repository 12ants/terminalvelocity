import { describe, expect, it } from 'vitest';
import {
  cleanName, randomRoomCode, readPlayerName, relayUrl, roomFromSearch, withRoom, writePlayerName,
} from '@/game/multiplayer/multiplayerConfig';
import { encodeState, normalizeRoom, parseServerMessage } from '@/game/multiplayer/protocol';

describe('multiplayer config', () => {
  it('uses the configured relay, else one on the page host', () => {
    expect(relayUrl('wss://relay.example/', { protocol: 'https:', hostname: 'game.example' })).toBe('wss://relay.example/');
    expect(relayUrl(undefined, { protocol: 'http:', hostname: '192.168.1.5' })).toBe('ws://192.168.1.5:3001');
    expect(relayUrl('  ', { protocol: 'https:', hostname: 'game.example' })).toBe('wss://game.example:3001');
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
  it('rounds a state to what is worth sending', () => {
    expect(encodeState({ lng: 18.123456789, lat: 59.987654321, y: 1.23456, h: 0.123456, m: 'foot', k: null })).toEqual({
      t: 'state', s: { lng: 18.1234568, lat: 59.9876543, y: 1.23, h: 0.123, m: 'foot', k: null },
    });
  });

  it('rejects what is not a message', () => {
    expect(parseServerMessage('not json')).toBeNull();
    expect(parseServerMessage('{"t":"nope"}')).toBeNull();
    expect(parseServerMessage('{"t":"join","id":"1","name":"x"}')).toBeNull();
    expect(parseServerMessage('{"t":"leave","id":2}')).toEqual({ t: 'leave', id: 2 });
  });

  it('drops a malformed peer from a welcome rather than the whole welcome', () => {
    const message = parseServerMessage(JSON.stringify({
      t: 'welcome', v: 1, id: 1, room: 'r', peers: [{ id: 2, name: 'Bo', s: null }, { id: 'x' }],
    }));
    expect(message).toEqual({ t: 'welcome', v: 1, id: 1, room: 'r', peers: [{ id: 2, name: 'Bo', s: null }] });
  });
});
