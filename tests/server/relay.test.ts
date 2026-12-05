import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { MAX_ROOM_PEERS, sanitizeName, sanitizeState, startRelay } from '../../server/relay.mjs';

type Relay = Awaited<ReturnType<typeof startRelay>>;
let relay: Relay | null = null;
const sockets: WebSocket[] = [];

afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.terminate();
  await relay?.close();
  relay = null;
});

interface Client {
  socket: WebSocket;
  messages: Array<Record<string, unknown>>;
  next(predicate?: (message: Record<string, unknown>) => boolean): Promise<Record<string, unknown>>;
  send(message: unknown): void;
}

async function connect(hello: Record<string, unknown> | null = { t: 'hello', v: 1, room: 'abc', name: 'Ada' }): Promise<Client> {
  relay ??= await startRelay({ port: 0, host: '127.0.0.1' });
  const socket = new WebSocket(`ws://127.0.0.1:${relay.port}`);
  sockets.push(socket);
  const messages: Array<Record<string, unknown>> = [];
  const waiters: Array<{ predicate: (m: Record<string, unknown>) => boolean; resolve: (m: Record<string, unknown>) => void }> = [];
  let read = 0;
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (waiter.predicate(message)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(message);
        return;
      }
    }
  });
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
  const client: Client = {
    socket,
    messages,
    next(predicate = () => true) {
      const found = messages.slice(read).find(predicate);
      if (found) {
        read = messages.indexOf(found) + 1;
        return Promise.resolve(found);
      }
      return new Promise((resolve) => waiters.push({
        predicate,
        resolve: (m) => { read = messages.indexOf(m) + 1; resolve(m); },
      }));
    },
    send(message) { socket.send(JSON.stringify(message)); },
  };
  if (hello) client.send(hello);
  return client;
}

const STATE = { lng: 18.1, lat: 59.3, y: 4, h: 1, m: 'foot', k: null };

describe('relay', () => {
  it('welcomes a player with who is already there, and tells them of the newcomer', async () => {
    const ada = await connect();
    expect(await ada.next()).toMatchObject({ t: 'welcome', room: 'abc', peers: [] });
    ada.send({ t: 'state', s: STATE });
    // The relay has to have it before Bo arrives, for Bo's welcome to carry it.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const bo = await connect({ t: 'hello', v: 1, room: 'ABC', name: 'Bo' });
    const welcome = await bo.next();
    expect(welcome).toMatchObject({ t: 'welcome', peers: [{ name: 'Ada', s: STATE }] });
    expect(await ada.next((m) => m.t === 'join')).toMatchObject({ name: 'Bo', id: welcome.id });
  });

  it('passes a state on to the others in the room only, without fields it does not know', async () => {
    const ada = await connect();
    await ada.next();
    const bo = await connect({ t: 'hello', v: 1, room: 'abc', name: 'Bo' });
    await bo.next();
    const stranger = await connect({ t: 'hello', v: 1, room: 'elsewhere', name: 'Cy' });
    await stranger.next();
    ada.send({ t: 'state', s: { ...STATE, admin: true } });
    const received = await bo.next((m) => m.t === 'state');
    expect(received.s).toEqual(STATE);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(stranger.messages.some((m) => m.t === 'state')).toBe(false);
    expect(ada.messages.some((m) => m.t === 'state')).toBe(false);
  });

  it('tells the room when someone leaves, and forgets an empty room', async () => {
    const ada = await connect();
    await ada.next();
    const bo = await connect({ t: 'hello', v: 1, room: 'abc', name: 'Bo' });
    const { id } = await bo.next();
    bo.socket.close();
    expect(await ada.next((m) => m.t === 'leave')).toEqual({ t: 'leave', id });
    ada.socket.close();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(relay!.roomSizes().size).toBe(0);
  });

  it('turns away another protocol version and a bad room code', async () => {
    const old = await connect({ t: 'hello', v: 0, room: 'abc', name: 'Old' });
    expect(await old.next()).toEqual({ t: 'error', code: 'version' });
    const bad = await connect({ t: 'hello', v: 1, room: 'no spaces', name: 'Bad' });
    expect(await bad.next()).toEqual({ t: 'error', code: 'bad-room' });
  });

  it('turns away a player past the room limit', async () => {
    for (let i = 0; i < MAX_ROOM_PEERS; i++) await (await connect()).next();
    const late = await connect();
    expect(await late.next()).toEqual({ t: 'error', code: 'room-full' });
  });

  it('cleans names and states', () => {
    expect(sanitizeName('  Ada\u0000  Lovelace  the  Countess ')).toBe('Ada Lovelace the Cou');
    expect(sanitizeName(42)).toBe('Guest');
    expect(sanitizeState({ ...STATE, lat: 91 })).toBeNull();
    expect(sanitizeState({ ...STATE, y: Number.NaN })).toBeNull();
    expect(sanitizeState({ ...STATE, m: '<script>' })).toBeNull();
    expect(sanitizeState({ ...STATE, k: undefined })).toEqual(STATE);
  });
});
