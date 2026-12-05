import { describe, expect, it, vi } from 'vitest';
import { MultiplayerClient, SEND_INTERVAL_MS, type MultiplayerStatus, type SocketLike } from '@/game/multiplayer/multiplayerClient';
import type { PeerState } from '@/game/multiplayer/protocol';

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: unknown[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  send(data: string) { this.sent.push(JSON.parse(data)); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  receive(message: unknown) { this.onmessage?.({ data: JSON.stringify(message) }); }
  drop() { this.readyState = 3; this.onclose?.(); }
}

const STATE: PeerState = { lng: 18.1, lat: 59.3, y: 12, h: 0.5, m: 'foot', k: null };

function setup() {
  const sockets: FakeSocket[] = [];
  const timers: Array<() => void> = [];
  const statuses: MultiplayerStatus[] = [];
  let now = 0;
  const client = new MultiplayerClient({
    url: 'ws://relay.test',
    room: 'abc',
    name: 'Ada',
    toLocal: (lng, lat) => ({ x: lng * 10, z: lat * 10 }),
    onStatus: (status) => statuses.push(status),
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    now: () => now,
    setTimer: (callback) => { timers.push(callback); return timers.length; },
    clearTimer: vi.fn(),
  });
  return {
    client, sockets, timers, statuses,
    advance(ms: number) { now += ms; },
    welcome(peers: unknown[] = []) {
      sockets.at(-1)!.open();
      sockets.at(-1)!.receive({ t: 'welcome', v: 1, id: 7, room: 'abc', peers });
    },
  };
}

describe('MultiplayerClient', () => {
  it('says hello with the room and name once the socket opens', () => {
    const { sockets } = setup();
    sockets[0].open();
    expect(sockets[0].sent).toEqual([{ t: 'hello', v: 1, room: 'abc', name: 'Ada' }]);
  });

  it('takes the peers already in the room from the welcome, with their last state', () => {
    const { client, welcome, statuses } = setup();
    welcome([{ id: 3, name: 'Bo', s: STATE }]);
    expect(statuses.at(-1)).toMatchObject({ connection: 'connected', peers: [{ id: 3, name: 'Bo' }] });
    const peer = client.peers.get(3)!;
    expect(peer.buffer.latest).toMatchObject({ x: 181, y: 12, z: 593, h: 0.5 });
  });

  it('sends no faster than the send interval, and a standing player only now and then', () => {
    const { client, sockets, welcome, advance } = setup();
    welcome();
    const states = () => sockets[0].sent.filter((m) => (m as { t: string }).t === 'state').length;
    client.update(STATE);
    client.update(STATE);
    expect(states()).toBe(1);
    advance(SEND_INTERVAL_MS);
    client.update({ ...STATE, lng: 18.2 });
    expect(states()).toBe(2);
    advance(SEND_INTERVAL_MS);
    client.update({ ...STATE, lng: 18.2 });
    expect(states()).toBe(2);
    advance(1000);
    client.update({ ...STATE, lng: 18.2 });
    expect(states()).toBe(3);
  });

  it('follows joins, states and leaves', () => {
    const { client, sockets, welcome, statuses } = setup();
    welcome();
    sockets[0].receive({ t: 'join', id: 4, name: 'Cy' });
    sockets[0].receive({ t: 'state', id: 4, s: { ...STATE, m: 'vehicle', k: 'helicopter' } });
    expect(client.peers.get(4)).toMatchObject({ name: 'Cy', mode: 'vehicle', kind: 'helicopter' });
    sockets[0].receive({ t: 'leave', id: 4 });
    expect(client.peers.size).toBe(0);
    expect(statuses.at(-1)!.peers).toEqual([]);
  });

  it('ignores a state with a number that is not one', () => {
    const { client, sockets, welcome } = setup();
    welcome([{ id: 3, name: 'Bo', s: null }]);
    sockets[0].onmessage?.({ data: '{"t":"state","id":3,"s":{"lng":"x","lat":1,"y":0,"h":0,"m":"foot"}}' });
    expect(client.peers.get(3)!.buffer.size).toBe(0);
  });

  it('reconnects after losing the relay, and forgets who was there meanwhile', () => {
    const { client, sockets, timers, welcome, statuses } = setup();
    welcome([{ id: 3, name: 'Bo', s: STATE }]);
    sockets[0].drop();
    expect(statuses.at(-1)).toMatchObject({ connection: 'reconnecting', peers: [] });
    expect(client.peers.size).toBe(0);
    timers.shift()!();
    expect(sockets).toHaveLength(2);
    welcome();
    expect(statuses.at(-1)!.connection).toBe('connected');
  });

  it('gives up on a refusal a retry cannot fix', () => {
    const { sockets, timers, statuses } = setup();
    sockets[0].open();
    sockets[0].receive({ t: 'error', code: 'room-full' });
    sockets[0].drop();
    expect(statuses.at(-1)).toMatchObject({ connection: 'failed', error: 'room-full' });
    expect(timers).toHaveLength(0);
  });

  it('stops for good: no reconnect, no more statuses', () => {
    const { client, sockets, timers, welcome, statuses } = setup();
    welcome();
    const count = statuses.length;
    client.stop();
    sockets[0].drop();
    expect(timers).toHaveLength(0);
    expect(statuses).toHaveLength(count);
  });
});
