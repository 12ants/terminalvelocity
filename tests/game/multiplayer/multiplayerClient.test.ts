import { describe, expect, it, vi } from 'vitest';
import {
  MultiplayerClient, SEND_INTERVAL_MS, type ApinatorLike, type ChannelLike, type MultiplayerSession, type MultiplayerStatus,
} from '@/game/multiplayer/multiplayerClient';
import type { PeerState } from '@/game/multiplayer/protocol';

type Handler = (data: unknown) => void;

class FakeChannel implements ChannelLike {
  subscribed = false;
  members: Array<{ user_id: string; user_info?: Record<string, unknown> }> = [];
  triggered: Array<{ event: string; data: unknown }> = [];
  throwOnTrigger = false;
  private handlers = new Map<string, Handler[]>();
  bind(event: string, callback: Handler) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback]); }
  trigger(event: string, data: unknown) {
    if (this.throwOnTrigger) throw new Error('not subscribed');
    this.triggered.push({ event, data });
  }
  getMembers() { return this.members; }
  emit(event: string, data?: unknown) { for (const h of this.handlers.get(event) ?? []) h(data); }
}

class FakeApinator implements ApinatorLike {
  state = 'initialized';
  connected = 0;
  disconnected = 0;
  channels = new Map<string, FakeChannel>();
  private handlers = new Map<string, Handler[]>();
  connect() { this.connected++; }
  disconnect() { this.disconnected++; }
  bind(event: string, callback: Handler) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), callback]); }
  subscribe(name: string) {
    const channel = new FakeChannel();
    this.channels.set(name, channel);
    return channel;
  }
  emit(event: string, data?: unknown) { for (const h of this.handlers.get(event) ?? []) h(data); }
}

const SESSION: MultiplayerSession = {
  appKey: 'k', cluster: 'eu', authEndpoint: '/auth', room: 'abc', name: 'Ada', userId: 'me123456',
};
const STATE: PeerState = { lng: 18.1, lat: 59.3, y: 12, h: 0.5, m: 'foot', k: null };

function setup(onChat?: (message: { id: string; name: string; text: string }) => void) {
  const apinator = new FakeApinator();
  const statuses: MultiplayerStatus[] = [];
  let now = 0;
  const client = new MultiplayerClient({
    ...SESSION,
    toLocal: (lng, lat) => ({ x: lng * 10, z: lat * 10 }),
    onStatus: (status) => statuses.push(status),
    onChat,
    createApinator: () => apinator,
    now: () => now,
  });
  const channel = apinator.channels.get('presence-tv-abc')!;
  return {
    client, apinator, channel, statuses,
    advance(ms: number) { now += ms; },
    join(members: Array<{ user_id: string; user_info?: Record<string, unknown> }> = []) {
      channel.members = [{ user_id: 'me123456' }, ...members];
      channel.emit('realtime:subscription_succeeded');
    },
  };
}

describe('MultiplayerClient', () => {
  it('connects and subscribes to the room as a presence channel', () => {
    const { apinator, channel } = setup();
    expect(apinator.connected).toBe(1);
    expect(channel).toBeDefined();
  });

  it('is joined once the presence subscription succeeds, with everyone but itself listed', () => {
    const { client, statuses, join } = setup();
    expect(client.status().connection).toBe('connecting');
    join([{ user_id: 'bo000001', user_info: { name: 'Bo' } }, { user_id: 'cy000002' }]);
    expect(statuses.at(-1)).toMatchObject({
      connection: 'connected', peers: [{ id: 'bo000001', name: 'Bo' }, { id: 'cy000002', name: 'Guest' }],
    });
  });

  it('sends no faster than the send interval, and a standing player only now and then', () => {
    const { client, channel, join, advance } = setup();
    join();
    const sent = () => channel.triggered.length;
    client.update(STATE);
    client.update(STATE);
    expect(sent()).toBe(1);
    expect(channel.triggered[0]).toMatchObject({ event: 'client-state', data: { u: 'me123456', s: STATE } });
    advance(SEND_INTERVAL_MS);
    client.update({ ...STATE, lng: 18.2 });
    expect(sent()).toBe(2);
    advance(SEND_INTERVAL_MS);
    client.update({ ...STATE, lng: 18.2 });
    expect(sent()).toBe(2);
    advance(1000);
    client.update({ ...STATE, lng: 18.2 });
    expect(sent()).toBe(3);
  });

  it('sends nothing before the room is joined, and tries again after a refused send', () => {
    const { client, channel, join, advance } = setup();
    client.update(STATE);
    expect(channel.triggered).toHaveLength(0);
    join();
    channel.throwOnTrigger = true;
    client.update(STATE);
    channel.throwOnTrigger = false;
    advance(1);
    client.update(STATE);
    expect(channel.triggered).toHaveLength(1);
  });

  it('follows members joining and leaving, and draws a peer from its state events', () => {
    const { client, channel, statuses, join } = setup();
    join();
    channel.emit('realtime:member_added', { user_id: 'bo000001', user_info: { name: 'Bo' } });
    channel.emit(
      'client-state',
      { u: 'bo000001', s: { ...STATE, m: 'vehicle', k: 'helicopter' } },
    );
    expect(client.peers.get('bo000001')).toMatchObject({ name: 'Bo', mode: 'vehicle', kind: 'helicopter' });
    expect(client.peers.get('bo000001')!.buffer.latest).toMatchObject({ x: 181, y: 12, z: 593, h: 0.5 });
    channel.emit('realtime:member_removed', { user_id: 'bo000001' });
    expect(client.peers.size).toBe(0);
    expect(statuses.at(-1)!.peers).toEqual([]);
  });

  it('ignores an echo of itself, a stranger, and a state with a number that is not one', () => {
    const { client, channel, join } = setup();
    join([{ user_id: 'bo000001' }]);
    channel.emit('client-state', { u: 'me123456', s: STATE });
    channel.emit('client-state', { u: 'nobody01', s: STATE });
    channel.emit('client-state', { u: 'bo000001', s: { ...STATE, lng: 'x' } });
    channel.emit('client-state', { u: 'bo000001', s: { ...STATE, m: '<script>' } });
    expect(client.peers.size).toBe(1);
    expect(client.peers.get('bo000001')!.buffer.size).toBe(0);
  });

  it('forgets the room when the connection drops, and rejoins on the next subscription', () => {
    const { client, apinator, statuses, join } = setup();
    join([{ user_id: 'bo000001' }]);
    apinator.emit('state_change', { previous: 'connected', current: 'disconnected' });
    expect(statuses.at(-1)).toMatchObject({ connection: 'reconnecting', peers: [] });
    expect(client.peers.size).toBe(0);
    join([{ user_id: 'bo000001' }]);
    expect(statuses.at(-1)).toMatchObject({ connection: 'connected', peers: [{ id: 'bo000001' }] });
  });

  it('reports a refused join, and a bad key, as failures with a reason', () => {
    const { statuses, channel, apinator } = setup();
    channel.emit('realtime:subscription_error', { type: 'AuthError', status: 403 });
    expect(statuses.at(-1)).toMatchObject({ connection: 'failed', error: 'auth-refused' });
    apinator.emit('realtime:error', { code: 4001, message: 'bad key' });
    expect(statuses.at(-1)).toMatchObject({ connection: 'failed', error: 'bad-key' });
  });

  it('fails when the SDK will not even start', () => {
    const statuses: MultiplayerStatus[] = [];
    const client = new MultiplayerClient({
      ...SESSION, toLocal: () => ({ x: 0, z: 0 }), onStatus: (s) => statuses.push(s),
      createApinator: () => { throw new Error('appKey'); },
    });
    expect(client.status()).toMatchObject({ connection: 'failed', error: 'bad-config' });
  });

  it('stops for good: disconnects and says no more', () => {
    const { client, apinator, statuses, join } = setup();
    join();
    const count = statuses.length;
    client.stop();
    apinator.emit('state_change', { previous: 'connected', current: 'disconnected' });
    expect(apinator.disconnected).toBe(1);
    expect(statuses).toHaveLength(count);
  });

  it('carries chat both ways: only from people in the room, cleaned, and not faster than once a second', () => {
    const onChat = vi.fn();
    const { client, channel, join, advance } = setup(onChat);
    expect(client.sendChat('too early')).toBe(false);
    join([{ user_id: 'bo000001', user_info: { name: 'Bo' } }]);
    expect(client.sendChat('  hello \n there  ')).toBe(true);
    expect(channel.triggered.at(-1)).toEqual({ event: 'client-chat', data: { u: 'me123456', t: 'hello there' } });
    advance(500);
    expect(client.sendChat('again')).toBe(false);
    advance(600);
    expect(client.sendChat('   ')).toBe(false);
    expect(client.sendChat('again')).toBe(true);

    channel.emit('client-chat', { u: 'bo000001', t: 'left at the bridge' });
    channel.emit('client-chat', { u: 'stranger', t: 'spam' });
    channel.emit('client-chat', { u: 'bo000001', t: 42 });
    expect(onChat).toHaveBeenCalledTimes(1);
    expect(onChat).toHaveBeenCalledWith(expect.objectContaining({ id: 'bo000001', name: 'Bo', text: 'left at the bridge' }));
  });

  it('keeps where each peer last was, for the map, and the mode in the snapshot', () => {
    const { client, channel, join } = setup();
    join([{ user_id: 'bo000001', user_info: { name: 'Bo' } }]);
    channel.emit('client-state', { u: 'bo000001', s: { ...STATE, m: 'vehicle', k: 'sedan' } });
    const peer = client.peers.get('bo000001')!;
    expect(peer).toMatchObject({ lng: 18.1, lat: 59.3, mode: 'vehicle', kind: 'sedan' });
    expect(peer.buffer.latest).toMatchObject({ m: 'vehicle', k: 'sedan' });
  });
});
