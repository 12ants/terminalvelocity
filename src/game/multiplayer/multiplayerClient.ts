/**
 * One room, over Apinator: joins the room's presence channel, sends the player's state as
 * client events, and keeps a SnapshotBuffer per peer for the scene to draw from.
 *
 * Pure of Three.js and of the runtime, so it is tested with a fake Apinator. The factory
 * and the clock are injected for exactly that reason.
 */
import { Apinator } from '@apinator/client';
import type { LocalPoint } from '@/world/types';
import type { CharacterId } from '@/game/player/characterCatalog';
import {
  CHAT_EVENT, channelNameFor, cleanChat, encodeState, parseChatPayload, parseStatePayload, STATE_EVENT,
  MAX_HIT_DAMAGE, MAX_HITS_PER_STATE, vehicleTarget, type ChatPayload, type Hit, type PeerInfo, type PeerState, type SeatClaim,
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
  /** Where they last said they were, or null before the first state: what the map and
   * teleport use, undelayed. */
  lng: number | null;
  lat: number | null;
  buffer: SnapshotBuffer;
  /** Which ambient-car model a 'traffic' ride is, from the last state. */
  variant: number | null;
  /** Their vehicle standing without them in it, drawn from its own buffer; `parkedKind`
   * is null when they have none out (or are in it, when the body buffer is the vehicle). */
  parked: SnapshotBuffer;
  parkedKind: string | null;
  parkedVariant: number | null;
  /** The seat they ride in someone else's vehicle, or null. */
  seat: SeatClaim | null;
  /** The body they wear, or null before the first state and for a sender that does not say. */
  character: CharacterId | null;
}

/** A hit another player landed on this page's player, already checked. */
export interface IncomingHit {
  from: string;
  name: string;
  damage: number;
  weapon: string;
  /** On this page's vehicle, driven or parked, rather than its player. */
  vehicle: boolean;
}

export interface ChatMessage {
  /** Who said it; 'self' for this page's own lines. */
  id: string;
  name: string;
  text: string;
  /** Local wall-clock ms. */
  at: number;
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
  /** A line from someone else in the room. */
  onChat?: (message: ChatMessage) => void;
  /** A hit another player says they landed on this one. */
  onHit?: (hit: IncomingHit) => void;
  createApinator?: (session: MultiplayerSession) => ApinatorLike;
  now?: () => number;
}

/**
 * Not ten a second: Apinator's rate limit on client events is not documented, and the
 * convention for this kind of service is ten a second per connection, so this stays under
 * it. SnapshotBuffer's delay is sized to this interval.
 */
export const SEND_INTERVAL_MS = 125;
/** Chat is not a stream: a line a second keeps a held key from using up the connection's
 * client-event budget that movement shares. */
const CHAT_INTERVAL_MS = 1000;
/** A player standing still is resent this often anyway, so a peer who joins, or whose
 * event was dropped, does not wait for them to move. */
const IDLE_RESEND_MS = 1000;

/** Most health points one sender can take off this page's player in a second, whatever
 * its frames claim: a shotgun at point-blank twice over. Anyone in the room can send. */
const HIT_BUDGET_PER_SECOND = 150;
/** Hits waiting to go out are dropped past this many: a player shooting faster than the
 * state frames leave has nothing more to say that the ones queued do not. Room for a wreck
 * and the crash that did it to reach every seat of a bus. */
const MAX_PENDING_HITS = 24;

function sameParked(a: PeerState['c'], b: PeerState['c']): boolean {
  if (!a || !b) return !a && !b;
  return a.k === b.k && a.v === b.v && a.lng === b.lng && a.lat === b.lat && a.y === b.y && a.h === b.h
    && a.p === b.p && a.l === b.l;
}

function sameState(a: PeerState, b: PeerState): boolean {
  // A hit is an event: it is never "the same as last time".
  if (a.x?.length || b.x?.length) return false;
  return a.lng === b.lng && a.lat === b.lat && a.y === b.y && a.h === b.h && a.m === b.m && a.k === b.k
    && a.p === b.p && a.l === b.l && a.v === b.v && sameParked(a.c, b.c)
    && a.s?.o === b.s?.o && a.s?.i === b.s?.i && a.b === b.b;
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
  private lastChatAt = -Infinity;
  private pendingHits: Hit[] = [];
  private hitCount = 0;
  /** Per sender: the last hit number applied, and the damage taken this second. */
  private readonly hitLedger = new Map<string, { n: number; windowStart: number; spent: number }>();
  private readonly now: () => number;
  private readonly apinator: ApinatorLike | null;
  private channel: ChannelLike | null = null;

  /** This page's own player id, the one peers address seats and hits to. */
  get selfId(): string {
    return this.options.userId;
  }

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
    // No more hits to a frame than a receiver reads from one (MAX_HITS_PER_STATE); the rest
    // go with the frames after. A wreck tells each of a bus's passengers at once, and they
    // were all sent in the one frame, of which every page read the first four.
    const batch = this.pendingHits.slice(0, MAX_HITS_PER_STATE);
    const sending = batch.length ? { ...state, x: batch } : state;
    const payload = encodeState(this.options.userId, sending);
    if (this.lastSent && sameState(this.lastSent, payload.s) && now - this.lastSentAt < IDLE_RESEND_MS) return;
    try {
      this.channel.trigger(STATE_EVENT, payload);
    } catch {
      // Refused for a reason that is gone by the next frame (the subscription still
      // settling, the socket mid-reconnect): the next send is a fraction of a second off.
      return;
    }
    // Without the hits: they went out once, and are not part of what "unchanged" means.
    this.lastSent = { ...payload.s, x: undefined };
    this.lastSentAt = now;
    this.pendingHits = this.pendingHits.slice(batch.length);
  }

  /** Tells `targetId` they were hit, or with `onVehicle` that their vehicle was, on the next
   * state frame. False when there is nobody of that id to hit, or the page is not in the room. */
  sendHit(targetId: string, damage: number, weapon: string, onVehicle = false): boolean {
    if (!this.joined || !this.peers.has(targetId) || !(damage > 0)) return false;
    if (this.pendingHits.length >= MAX_PENDING_HITS) this.pendingHits.shift();
    this.hitCount += 1;
    this.pendingHits.push({
      t: onVehicle ? vehicleTarget(targetId) : targetId, a: Math.min(damage, MAX_HIT_DAMAGE), w: weapon, n: this.hitCount,
    });
    return true;
  }

  /** Says a line to the room. False when it was not sent: not joined, empty, or too soon
   * after the last one. */
  sendChat(text: string): boolean {
    const clean = cleanChat(text);
    if (!clean || !this.joined || !this.channel) return false;
    const now = this.now();
    if (now - this.lastChatAt < CHAT_INTERVAL_MS) return false;
    const payload: ChatPayload = { u: this.options.userId, t: clean };
    try {
      this.channel.trigger(CHAT_EVENT, payload);
    } catch {
      return false;
    }
    this.lastChatAt = now;
    return true;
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
    this.hitLedger.clear();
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
    channel.bind(CHAT_EVENT, (data) => {
      const message = parseChatPayload(data);
      const peer = message ? this.peers.get(message.id) : undefined;
      if (message && peer) this.options.onChat?.({ id: peer.id, name: peer.name, text: message.text, at: Date.now() });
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
      id, name: typeof name === 'string' && name ? name : 'Guest', mode: 'foot', kind: null, lng: null, lat: null, buffer: new SnapshotBuffer(),
      variant: null, parked: new SnapshotBuffer(), parkedKind: null, parkedVariant: null, seat: null, character: null,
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
    peer.lng = state.lng;
    peer.lat = state.lat;
    peer.variant = state.v ?? null;
    peer.seat = state.s ?? null;
    peer.character = state.b ?? null;
    const t = this.now();
    peer.buffer.push({
      t, x: local.x, y: state.y, z: local.z, h: state.h, m: state.m, k: state.k, p: state.p ?? 0, l: state.l ?? 0, v: state.v ?? null,
    });
    if (state.c) {
      const parked = this.options.toLocal(state.c.lng, state.c.lat);
      if (peer.parkedKind !== state.c.k || peer.parkedVariant !== state.c.v) peer.parked = new SnapshotBuffer();
      peer.parkedKind = state.c.k;
      peer.parkedVariant = state.c.v;
      peer.parked.push({ t, x: parked.x, y: state.c.y, z: parked.z, h: state.c.h, p: state.c.p, l: state.c.l });
    } else {
      peer.parkedKind = null;
      peer.parkedVariant = null;
    }
    for (const hit of state.x ?? []) this.receiveHit(peer, hit, t);
  }

  private receiveHit(peer: RemotePeer, hit: Hit, now: number): void {
    const vehicle = hit.t === vehicleTarget(this.options.userId);
    if (hit.t !== this.options.userId && !vehicle) return;
    const ledger = this.hitLedger.get(peer.id) ?? { n: -1, windowStart: now, spent: 0 };
    this.hitLedger.set(peer.id, ledger);
    // Numbers only go up: a frame that is repeated, or replayed, applies nothing twice.
    if (hit.n <= ledger.n) return;
    ledger.n = hit.n;
    if (now - ledger.windowStart >= 1000) {
      ledger.windowStart = now;
      ledger.spent = 0;
    }
    const allowed = Math.min(Math.min(hit.a, MAX_HIT_DAMAGE), HIT_BUDGET_PER_SECOND - ledger.spent);
    if (allowed <= 0) return;
    ledger.spent += allowed;
    this.options.onHit?.({ from: peer.id, name: peer.name, damage: allowed, weapon: hit.w, vehicle });
  }
}
