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

function setup(
  onChat?: (message: { id: string; name: string; text: string }) => void,
  onHit?: (hit: { from: string; name: string; damage: number; weapon: string; vehicle: boolean }) => void,
) {
  const apinator = new FakeApinator();
  const statuses: MultiplayerStatus[] = [];
  let now = 0;
  const client = new MultiplayerClient({
    ...SESSION,
    toLocal: (lng, lat) => ({ x: lng * 10, z: lat * 10 }),
    onStatus: (status) => statuses.push(status),
    onChat,
    onHit,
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
    channel.emit('client-state', { u: 'bo000001', s: { ...STATE, m: 'vehicle', k: 'traffic' } });
    const peer = client.peers.get('bo000001')!;
    expect(peer).toMatchObject({ lng: 18.1, lat: 59.3, mode: 'vehicle', kind: 'traffic' });
    expect(peer.buffer.latest).toMatchObject({ m: 'vehicle', k: 'traffic' });
  });

  describe('hits and vehicles', () => {
    const wire = (s: Record<string, unknown>) => ({ u: 'bo000001', s: { lng: 18.1, lat: 59.3, y: 1, h: 0, m: 'foot', k: null, ...s } });

    it('applies a hit meant for this player, once, and none meant for anyone else', () => {
      const hits: Array<{ damage: number; name: string }> = [];
      const { channel, join } = setup(undefined, (hit) => hits.push(hit));
      join([{ user_id: 'bo000001', user_info: { name: 'Bo' } }]);
      const hit = { t: 'me123456', a: 25, w: 'pistol', n: 1 };
      channel.emit('client-state', wire({ x: [hit, { ...hit, t: 'cy000002', n: 2 }] }));
      channel.emit('client-state', wire({ x: [hit] }));
      expect(hits).toEqual([{ from: 'bo000001', name: 'Bo', damage: 25, weapon: 'pistol', vehicle: false }]);
    });

    it('tells a hit on this player\'s vehicle from one on the player, and ignores one on another\'s', () => {
      const hits: Array<{ damage: number; vehicle: boolean }> = [];
      const { channel, join } = setup(undefined, (hit) => hits.push(hit));
      join([{ user_id: 'bo000001', user_info: { name: 'Bo' } }]);
      channel.emit('client-state', wire({
        x: [{ t: 'me123456:v', a: 40, w: 'shotgun', n: 1 }, { t: 'cy000002:v', a: 40, w: 'shotgun', n: 2 }],
      }));
      expect(hits).toEqual([expect.objectContaining({ damage: 40, vehicle: true })]);
    });

    it('addresses a hit on a vehicle so a build that knows only players drops it', () => {
      const { client, channel, advance, join } = setup();
      join([{ user_id: 'bo000001' }]);
      client.update(STATE);
      advance(SEND_INTERVAL_MS);
      expect(client.sendHit('bo000001', 30, 'pistol', true)).toBe(true);
      client.update(STATE);
      const sent = channel.triggered.filter((t) => t.event === 'client-state');
      const [hit] = (sent[1].data as { s: { x: Array<{ t: string }> } }).s.x;
      expect(hit.t).toBe('bo000001:v');
      // What an older page compares a hit's target with: its own id, exactly.
      expect(hit.t).not.toBe('bo000001');
      expect(/^[A-Za-z0-9_-]{1,40}$/.test(hit.t)).toBe(false);
    });

    it('caps what one sender can do to this player in a second', () => {
      const hits: number[] = [];
      const { channel, join } = setup(undefined, (hit) => hits.push(hit.damage));
      join([{ user_id: 'bo000001' }]);
      for (let n = 1; n <= 6; n++) channel.emit('client-state', wire({ x: [{ t: 'me123456', a: 90, w: 'shotgun', n }] }));
      expect(hits.reduce((sum, damage) => sum + damage, 0)).toBeLessThanOrEqual(150);
    });

    it('sends a landed hit on the next frame whatever else is unchanged, and only once', () => {
      const { client, channel, advance, join } = setup();
      join([{ user_id: 'bo000001' }]);
      client.update(STATE);
      advance(SEND_INTERVAL_MS);
      expect(client.sendHit('bo000001', 25, 'pistol')).toBe(true);
      client.update(STATE);
      const sent = channel.triggered.filter((t) => t.event === 'client-state');
      expect(sent).toHaveLength(2);
      expect((sent[1].data as { s: { x: unknown[] } }).s.x).toEqual([{ t: 'bo000001', a: 25, w: 'pistol', n: 1 }]);
      advance(SEND_INTERVAL_MS);
      client.update(STATE);
      expect(channel.triggered.filter((t) => t.event === 'client-state')).toHaveLength(2);
    });

    it('sends no more hits to a frame than a receiver reads, and the rest with the next', () => {
      const { client, channel, advance, join } = setup();
      join([{ user_id: 'bo000001' }]);
      client.update(STATE);
      for (let i = 0; i < 7; i++) expect(client.sendHit('bo000001', 10, 'wreck')).toBe(true);
      const sentHits = () => channel.triggered
        .filter((t) => t.event === 'client-state')
        .map((t) => (t.data as { s: { x?: Array<{ n: number }> } }).s.x ?? []);
      for (let frame = 0; frame < 4; frame++) {
        advance(SEND_INTERVAL_MS);
        client.update(STATE);
      }
      const frames = sentHits().filter((hits) => hits.length > 0);
      expect(frames.map((hits) => hits.length)).toEqual([4, 3]);
      expect(frames.flat().map((hit) => hit.n)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });

    it('will not hit someone who is not in the room', () => {
      const { client, join } = setup();
      join([]);
      expect(client.sendHit('ghost', 25, 'pistol')).toBe(false);
    });

    it('keeps a peer’s vehicle after it gets out, and the seat it rides in', () => {
      const { client, channel, join } = setup();
      join([{ user_id: 'bo000001' }]);
      const parked = { k: 'traffic', v: null, lng: 18.2, lat: 59.4, y: 3, h: 1, p: 0.1, l: 0 };
      channel.emit('client-state', wire({ c: parked }));
      const peer = client.peers.get('bo000001')!;
      expect(peer.parkedKind).toBe('traffic');
      expect(peer.parked.latest).toMatchObject({ x: 182, z: 594, y: 3, h: 1, p: 0.1 });
      channel.emit('client-state', wire({ s: { o: 'cy000002', i: 2 } }));
      expect(peer.seat).toEqual({ o: 'cy000002', i: 2 });
      expect(peer.parkedKind).toBeNull();
    });
  });
});
