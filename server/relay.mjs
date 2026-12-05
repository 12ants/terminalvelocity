/**
 * The multiplayer relay: a WebSocket server that groups players into rooms and passes each
 * player's latest state on to everyone else in the room. It simulates nothing and decides
 * nothing about the game; every client is the authority on its own body, so the relay only
 * has to keep rooms apart and keep a misbehaving client from flooding the others.
 *
 * Not deployed with the game: Vercel serves the static build and cannot hold a WebSocket
 * open. Run it anywhere Node runs (`pnpm mp:server`, PORT to choose the port) and point the
 * build at it with VITE_MULTIPLAYER_URL. See docs/multiplayer.md.
 *
 * The protocol is mirrored on the client in src/game/multiplayer/protocol.ts; a change to
 * one is a change to both, and PROTOCOL_VERSION is what lets an old tab hear about it.
 */
import { WebSocketServer } from 'ws';
import { pathToFileURL } from 'node:url';

export const PROTOCOL_VERSION = 1;

/** A client sends at 10 Hz. Twice that, sustained, is a broken or hostile client, and
 * relaying it would multiply its traffic by the room's size. */
const MAX_STATES_PER_SECOND = 20;
/** A state message is about 120 bytes. Anything far bigger is not one, and parsing it
 * would be the cost. */
const MAX_MESSAGE_BYTES = 1024;
export const MAX_ROOM_PEERS = 32;
const MAX_NAME_LENGTH = 20;
const ROOM_PATTERN = /^[a-z0-9-]{1,32}$/;
const MODE_PATTERN = /^[a-z]{1,12}$/;
/** A socket whose network vanished never sends a close, and would sit in its room as a
 * frozen player for ever. One missed pong in this interval and it is dropped. */
const HEARTBEAT_MS = 15_000;
/** A connection that never says hello is holding a socket open for nothing. */
const HELLO_TIMEOUT_MS = 10_000;

/** Lowercased, trimmed, and null if it is not a room code the relay accepts. */
export function normalizeRoom(value) {
  if (typeof value !== 'string') return null;
  const room = value.trim().toLowerCase();
  return ROOM_PATTERN.test(room) ? room : null;
}

/** Control characters out, whitespace collapsed, cut to length; a blank name is a guest's. */
export function sanitizeName(value) {
  const name = typeof value === 'string'
    // eslint-disable-next-line no-control-regex
    ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH)
    : '';
  return name || 'Guest';
}

function finiteIn(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** The state as the relay will pass it on, rebuilt field by field so nothing a client
 * tacks on reaches the others; null if it is not a state. */
export function sanitizeState(value) {
  if (!value || typeof value !== 'object') return null;
  const { lng, lat, y, h, m, k } = value;
  if (!finiteIn(lng, -180, 180) || !finiteIn(lat, -90, 90)) return null;
  if (!finiteIn(y, -1000, 20_000) || !finiteIn(h, -10, 10)) return null;
  if (typeof m !== 'string' || !MODE_PATTERN.test(m)) return null;
  if (k !== null && k !== undefined && (typeof k !== 'string' || !MODE_PATTERN.test(k))) return null;
  return { lng, lat, y, h, m, k: k ?? null };
}

function send(socket, message) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

/**
 * Starts a relay on `port` (0 picks a free one). Resolves once it is listening, with the
 * port it got and a close that ends every connection.
 */
export function startRelay({ port = 3001, host, log = () => {} } = {}) {
  /** room -> Map<id, peer> */
  const rooms = new Map();
  let nextId = 1;
  const wss = new WebSocketServer({ port, host, maxPayload: MAX_MESSAGE_BYTES });

  function broadcast(room, fromId, message) {
    const peers = rooms.get(room);
    if (!peers) return;
    const text = JSON.stringify(message);
    for (const [id, peer] of peers) {
      if (id !== fromId && peer.socket.readyState === peer.socket.OPEN) peer.socket.send(text);
    }
  }

  function leave(peer) {
    const peers = rooms.get(peer.room);
    if (!peers?.delete(peer.id)) return;
    if (peers.size === 0) rooms.delete(peer.room);
    broadcast(peer.room, peer.id, { t: 'leave', id: peer.id });
    log(`${peer.name} (${peer.id}) left ${peer.room}`);
  }

  wss.on('connection', (socket) => {
    /** Set by hello; until then the socket is in no room and may only say hello. */
    let peer = null;
    let alive = true;
    let windowStart = Date.now();
    let windowCount = 0;
    const helloTimer = setTimeout(() => {
      if (!peer) socket.close(4000, 'no hello');
    }, HELLO_TIMEOUT_MS);

    socket.on('pong', () => { alive = true; });
    socket.heartbeat = () => {
      if (!alive) {
        socket.terminate();
        return;
      }
      alive = false;
      socket.ping();
    };

    socket.on('message', (data, isBinary) => {
      if (isBinary) return;
      let message;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (!message || typeof message !== 'object') return;

      if (!peer) {
        if (message.t !== 'hello') return;
        if (message.v !== PROTOCOL_VERSION) {
          send(socket, { t: 'error', code: 'version' });
          socket.close(4001, 'version');
          return;
        }
        const room = normalizeRoom(message.room);
        if (!room) {
          send(socket, { t: 'error', code: 'bad-room' });
          socket.close(4002, 'bad room');
          return;
        }
        const peers = rooms.get(room) ?? new Map();
        if (peers.size >= MAX_ROOM_PEERS) {
          send(socket, { t: 'error', code: 'room-full' });
          socket.close(4003, 'room full');
          return;
        }
        clearTimeout(helloTimer);
        peer = { id: nextId++, room, name: sanitizeName(message.name), socket, state: null };
        send(socket, {
          t: 'welcome',
          v: PROTOCOL_VERSION,
          id: peer.id,
          room,
          peers: [...peers.values()].map(({ id, name, state }) => ({ id, name, s: state })),
        });
        peers.set(peer.id, peer);
        rooms.set(room, peers);
        broadcast(room, peer.id, { t: 'join', id: peer.id, name: peer.name });
        log(`${peer.name} (${peer.id}) joined ${room}, ${peers.size} there`);
        return;
      }

      if (message.t === 'state') {
        const now = Date.now();
        if (now - windowStart >= 1000) {
          windowStart = now;
          windowCount = 0;
        }
        if (++windowCount > MAX_STATES_PER_SECOND) return;
        const state = sanitizeState(message.s);
        if (!state) return;
        peer.state = state;
        broadcast(peer.room, peer.id, { t: 'state', id: peer.id, s: state });
      }
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      if (peer) leave(peer);
    });
    socket.on('error', () => {});
  });

  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) socket.heartbeat?.();
  }, HEARTBEAT_MS);

  return new Promise((resolve, reject) => {
    wss.once('error', reject);
    wss.once('listening', () => {
      const address = wss.address();
      resolve({
        port: typeof address === 'object' && address ? address.port : port,
        roomSizes: () => new Map([...rooms].map(([room, peers]) => [room, peers.size])),
        close: () => new Promise((done) => {
          clearInterval(heartbeat);
          for (const socket of wss.clients) socket.terminate();
          wss.close(() => done());
        }),
      });
    });
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.PORT) || 3001;
  const relay = await startRelay({ port, log: (line) => console.log(`[relay] ${line}`) });
  console.log(`[relay] listening on ws://0.0.0.0:${relay.port}`);
  const stop = () => relay.close().then(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
