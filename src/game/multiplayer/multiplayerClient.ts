/**
 * One connection to the relay (server/relay.mjs): joins a room, sends the player's state,
 * and keeps a SnapshotBuffer per peer for the scene to draw from.
 *
 * Pure of Three.js and of the runtime, so it is tested with a fake socket. The socket
 * factory and the clock are injected for exactly that reason.
 */
import type { LocalPoint } from '@/world/types';
import {
  encodeState, parseServerMessage, PROTOCOL_VERSION,
  type ClientMessage, type PeerInfo, type PeerState,
} from './protocol';
import { SnapshotBuffer } from './snapshotBuffer';

export type MultiplayerConnection = 'connecting' | 'connected' | 'reconnecting' | 'failed';

export interface MultiplayerStatus {
  connection: MultiplayerConnection;
  room: string;
  /** Everyone else in the room, in the order they joined. */
  peers: PeerInfo[];
  /** Why the relay turned us away, when `connection` is 'failed'. */
  error: string | null;
}

export interface RemotePeer extends PeerInfo {
  mode: string;
  kind: string | null;
  buffer: SnapshotBuffer;
}

/** The part of a WebSocket this uses, so a test can stand in for it. */
export interface SocketLike {
  readyState: number;
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: (() => void) | null;
  onerror: (() => void) | null;
}

/** Which relay, which room, and what to be called there. */
export interface MultiplayerSession {
  url: string;
  room: string;
  name: string;
}

export interface MultiplayerClientOptions extends MultiplayerSession {
  /** lng/lat into this page's local metres (lngLatToLocal with WORLD_ORIGIN). */
  toLocal: (lng: number, lat: number) => LocalPoint;
  onStatus: (status: MultiplayerStatus) => void;
  createSocket?: (url: string) => SocketLike;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/** Ten a second: enough for the interpolation delay to hide, a fraction of what a room of
 * players moving at once would cost at the frame rate. */
export const SEND_INTERVAL_MS = 100;
/** A player standing still is resent this often anyway, so a peer who joins, or whose
 * packet was dropped, does not wait for them to move. */
const IDLE_RESEND_MS = 1000;
const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 15_000;
/** Turned away for a reason a retry cannot fix. */
const FATAL_ERRORS = new Set(['version', 'bad-room', 'room-full']);
const OPEN = 1;

function sameState(a: PeerState, b: PeerState): boolean {
  return a.lng === b.lng && a.lat === b.lat && a.y === b.y && a.h === b.h && a.m === b.m && a.k === b.k;
}

export class MultiplayerClient {
  readonly peers = new Map<number, RemotePeer>();
  private socket: SocketLike | null = null;
  private connection: MultiplayerConnection = 'connecting';
  private error: string | null = null;
  private stopped = false;
  private retryMs = RECONNECT_MIN_MS;
  private retryTimer: unknown = null;
  private lastSentAt = -Infinity;
  private lastSent: PeerState | null = null;
  private readonly now: () => number;
  private readonly createSocket: (url: string) => SocketLike;
  private readonly setTimer: (callback: () => void, ms: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;

  constructor(private readonly options: MultiplayerClientOptions) {
    this.now = options.now ?? (() => performance.now());
    this.createSocket = options.createSocket ?? ((url) => new WebSocket(url) as unknown as SocketLike);
    this.setTimer = options.setTimer ?? ((callback, ms) => setTimeout(callback, ms));
    this.clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.connect();
  }

  get room(): string {
    return this.options.room;
  }

  /** Whether this is already that session, so asking for it again keeps the connection. */
  matches(session: MultiplayerSession): boolean {
    const { url, room, name } = this.options;
    return session.url === url && session.room === room && session.name === name;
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
    if (this.socket?.readyState !== OPEN || this.connection !== 'connected') return;
    const now = this.now();
    if (now - this.lastSentAt < SEND_INTERVAL_MS) return;
    const message = encodeState(state);
    if (message.t !== 'state') return;
    if (this.lastSent && sameState(this.lastSent, message.s) && now - this.lastSentAt < IDLE_RESEND_MS) return;
    this.send(message);
    this.lastSent = message.s;
    this.lastSentAt = now;
  }

  stop(): void {
    this.stopped = true;
    if (this.retryTimer !== null) this.clearTimer(this.retryTimer);
    this.retryTimer = null;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.peers.clear();
  }

  private send(message: ClientMessage): void {
    this.socket?.send(JSON.stringify(message));
  }

  private emit(): void {
    this.options.onStatus(this.status());
  }

  private connect(): void {
    let socket: SocketLike;
    try {
      socket = this.createSocket(this.options.url);
    } catch {
      // A malformed URL throws synchronously; nothing will ever make it connect.
      this.connection = 'failed';
      this.error = 'bad-url';
      this.emit();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.send({ t: 'hello', v: PROTOCOL_VERSION, room: this.options.room, name: this.options.name });
    };
    socket.onmessage = (event) => {
      if (typeof event.data === 'string') this.receive(event.data);
    };
    socket.onerror = () => {};
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.peers.clear();
      if (this.stopped || this.connection === 'failed') {
        this.emit();
        return;
      }
      this.connection = 'reconnecting';
      this.emit();
      this.retryTimer = this.setTimer(() => {
        this.retryTimer = null;
        if (!this.stopped) this.connect();
      }, this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, RECONNECT_MAX_MS);
    };
  }

  private receive(text: string): void {
    const message = parseServerMessage(text);
    if (!message) return;
    switch (message.t) {
      case 'welcome':
        this.connection = 'connected';
        this.error = null;
        this.retryMs = RECONNECT_MIN_MS;
        this.lastSent = null;
        this.lastSentAt = -Infinity;
        this.peers.clear();
        for (const peer of message.peers) {
          this.addPeer(peer.id, peer.name);
          if (peer.s) this.applyState(peer.id, peer.s);
        }
        this.emit();
        return;
      case 'join':
        this.addPeer(message.id, message.name);
        this.emit();
        return;
      case 'leave':
        if (this.peers.delete(message.id)) this.emit();
        return;
      case 'state':
        this.applyState(message.id, message.s);
        return;
      case 'error':
        if (FATAL_ERRORS.has(message.code)) {
          this.connection = 'failed';
          this.error = message.code;
          this.emit();
        }
        return;
    }
  }

  private addPeer(id: number, name: string): RemotePeer {
    let peer = this.peers.get(id);
    if (!peer) {
      peer = { id, name, mode: 'foot', kind: null, buffer: new SnapshotBuffer() };
      this.peers.set(id, peer);
    }
    return peer;
  }

  private applyState(id: number, state: PeerState): void {
    // A state can beat its join here only if the relay is not ours; take it as a join.
    const peer = this.peers.get(id) ?? this.addPeer(id, 'Guest');
    const local = this.options.toLocal(state.lng, state.lat);
    peer.mode = state.m;
    peer.kind = state.k;
    peer.buffer.push({ t: this.now(), x: local.x, y: state.y, z: local.z, h: state.h });
  }
}
