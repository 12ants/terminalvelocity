/**
 * One room, over Apinator: joins the room's presence channel, sends the player's state as
 * client events, and keeps a SnapshotBuffer per peer for the scene to draw from.
 *
 * Pure of Three.js and of the runtime, so it is tested with a fake Apinator. The factory
 * and the clock are injected for exactly that reason.
 */
import { Apinator } from '@apinator/client';
import type { LocalPoint } from '@/world/types';
import {
  channelNameFor, encodeState, parseStatePayload, STATE_EVENT,
  type PeerInfo, type PeerState,
} from './protocol';
import { SnapshotBuffer } from './snapshotBuffer';

export type MultiplayerConnection = 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface MultiplayerStatus {
  connection: MultiplayerConnection;
  room: string;
  /** Everyone else in the room, in the order they joined. */
  peers: PeerInfo[];
  /** Why the room could not be joined, when `connection` is 'failed'. */
  error: string | null;
}

export interface RemotePeer extends PeerInfo {
  mode: string;
  kind: string | null;
  buffer: SnapshotBuffer;
}

/** Which Apinator app, which room, and who to be there. */
export interface MultiplayerSession {
  appKey: string;
  cluster: string;
  /** Signs the right to join the room's presence channel (api/realtime/auth.ts). */
  authEndpoint: string;
  room: string;
  name: string;
  /** Random per page load; see PeerInfo.id. */
  userId: string;
}

interface MemberInfo {
  user_id: string;
  user_info?: Record<string, unknown>;
}

/** The part of Apinator's channel this uses, so a test can stand in for it. */
export interface ChannelLike {
  subscribed: boolean;
  bind(event: string, callback: (data: unknown) => void): unknown;
  trigger(event: string, data: unknown): unknown;
  getMembers?(): MemberInfo[];
  me?: MemberInfo;
}

export interface ApinatorLike {
  state: string;
  connect(): unknown;
  disconnect(): unknown;
  bind(event: string, callback: (data: unknown) => void): unknown;
  subscribe(channel: string): ChannelLike;
}

export interface MultiplayerClientOptions extends MultiplayerSession {
  /** lng/lat into this page's local metres (lngLatToLocal with WORLD_ORIGIN). */
  toLocal: (lng: number, lat: number) => LocalPoint;
  onStatus: (status: MultiplayerStatus) => void;
  createApinator?: (session: MultiplayerSession) => ApinatorLike;
  now?: () => number;
}

/**
 * Not ten a second: Apinator's rate limit on client events is not documented, and the
 * convention for this kind of service is ten a second per connection, so this stays under
 * it. SnapshotBuffer's delay is sized to this interval.
 */
export const SEND_INTERVAL_MS = 125;
/** A player standing still is resent this often anyway, so a peer who joins, or whose
 * event was dropped, does not wait for them to move. */
const IDLE_RESEND_MS = 1000;

function sameState(a: PeerState, b: PeerState): boolean {
  return a.lng === b.lng && a.lat === b.lat && a.y === b.y && a.h === b.h && a.m === b.m && a.k === b.k;
}

function defaultCreate(session: MultiplayerSession): ApinatorLike {
  const query = new URLSearchParams({ uid: session.userId, name: session.name });
  return new Apinator({
    appKey: session.appKey,
    cluster: session.cluster,
    // The name and id ride the URL because the SDK posts only the socket and channel.
    authEndpoint: `${session.authEndpoint}?${query}`,
  }) as unknown as ApinatorLike;
}

export class MultiplayerClient {
  readonly peers = new Map<string, RemotePeer>();
  private connection: MultiplayerConnection = 'connecting';
  private error: string | null = null;
  private stopped = false;
  private joined = false;
  private lastSentAt = -Infinity;
  private lastSent: PeerState | null = null;
  private readonly now: () => number;
  private readonly apinator: ApinatorLike | null;
  private channel: ChannelLike | null = null;

  constructor(private readonly options: MultiplayerClientOptions) {
    this.now = options.now ?? (() => performance.now());
    let apinator: ApinatorLike | null = null;
    try {
      apinator = (options.createApinator ?? defaultCreate)(options);
    } catch {
      // The SDK throws on a missing key or cluster; nothing will ever make that connect.
      this.connection = 'failed';
      this.error = 'bad-config';
    }
    this.apinator = apinator;
    if (apinator) this.start(apinator);
    else queueMicrotask(() => this.emit());
  }

  get room(): string {
    return this.options.room;
  }

  /** Whether this is already that session, so asking for it again keeps the connection. */
  matches(session: MultiplayerSession): boolean {
    const o = this.options;
    return session.appKey === o.appKey && session.cluster === o.cluster && session.authEndpoint === o.authEndpoint
      && session.room === o.room && session.name === o.name && session.userId === o.userId;
  }

  status(): MultiplayerStatus {
    return {
      connection: this.connection,
      room: this.options.room,
      peers: [...this.peers.values()].map(({ id, name }) => ({ id, name })),
      error: this.error,
    };
  }

  /** Called every frame with the player's state; sends at most every SEND_INTERVAL_MS, and
   * a standing player only every IDLE_RESEND_MS. */
  update(state: PeerState): void {
    if (!this.joined || !this.channel) return;
    const now = this.now();
    if (now - this.lastSentAt < SEND_INTERVAL_MS) return;
    const payload = encodeState(this.options.userId, state);
    if (this.lastSent && sameState(this.lastSent, payload.s) && now - this.lastSentAt < IDLE_RESEND_MS) return;
    try {
      this.channel.trigger(STATE_EVENT, payload);
    } catch {
      // Refused for a reason that is gone by the next frame (the subscription still
      // settling, the socket mid-reconnect): the next send is a fraction of a second off.
      return;
    }
    this.lastSent = payload.s;
    this.lastSentAt = now;
  }

  stop(): void {
    this.stopped = true;
    this.joined = false;
    try {
      this.apinator?.disconnect();
    } catch {
      // Already closed.
    }
    this.peers.clear();
  }

  private emit(): void {
    if (!this.stopped) this.options.onStatus(this.status());
  }

  private start(apinator: ApinatorLike): void {
    apinator.bind('state_change', (change) => {
      const current = (change as { current?: string } | null)?.current;
      if (this.stopped || this.connection === 'failed') return;
      if (current === 'connected') {
        // Connected is not joined: the presence subscription still has to be signed.
        if (!this.joined) this.connection = 'connecting';
      } else if (current === 'connecting' || current === 'disconnected' || current === 'unavailable') {
        // A drop takes the room with it; the subscription is made again on reconnect.
        const wasJoined = this.joined;
        this.joined = false;
        this.peers.clear();
        this.connection = wasJoined || this.connection === 'reconnecting' ? 'reconnecting' : this.connection;
        if (current === 'unavailable') this.fail('unavailable');
      }
      this.emit();
    });
    apinator.bind('realtime:error', (data) => {
      this.fail((data as { code?: number } | null)?.code === 4001 ? 'bad-key' : 'refused');
      this.emit();
    });
    const channel = apinator.subscribe(channelNameFor(this.options.room));
    this.channel = channel;
    channel.bind('realtime:subscription_succeeded', () => {
      this.joined = true;
      this.connection = 'connected';
      this.error = null;
      this.lastSent = null;
      this.lastSentAt = -Infinity;
      this.peers.clear();
      for (const member of channel.getMembers?.() ?? []) this.addMember(member);
      this.emit();
    });
    channel.bind('realtime:subscription_error', (data) => {
      const status = (data as { status?: number } | null)?.status;
      this.fail(status === 403 ? 'auth-refused' : 'auth-failed');
      this.emit();
    });
    channel.bind('realtime:member_added', (member) => {
      if (this.addMember(member as MemberInfo)) this.emit();
    });
    channel.bind('realtime:member_removed', (member) => {
      const id = (member as { user_id?: unknown } | null)?.user_id;
      if (typeof id === 'string' && this.peers.delete(id)) this.emit();
    });
    channel.bind(STATE_EVENT, (data) => {
      const message = parseStatePayload(data);
      if (message) this.applyState(message.id, message.state);
    });
    apinator.connect();
  }

  private fail(error: string): void {
    this.connection = 'failed';
    this.error = error;
    this.joined = false;
  }

  private addMember(member: MemberInfo | null | undefined): boolean {
    const id = member?.user_id;
    if (typeof id !== 'string' || id === this.options.userId || this.peers.has(id)) return false;
    const name = member?.user_info?.name;
    this.peers.set(id, {
      id, name: typeof name === 'string' && name ? name : 'Guest', mode: 'foot', kind: null, buffer: new SnapshotBuffer(),
    });
    return true;
  }

  private applyState(id: string, state: PeerState): void {
    // Only people the room's presence says are there: a state from anyone else is noise,
    // and one from ourselves is an echo.
    const peer = this.peers.get(id);
    if (!peer) return;
    const local = this.options.toLocal(state.lng, state.lat);
    peer.mode = state.m;
    peer.kind = state.k;
    peer.buffer.push({ t: this.now(), x: local.x, y: state.y, z: local.z, h: state.h });
  }
}
