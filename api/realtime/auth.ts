/**
 * Signs a player's right to join a multiplayer room: Apinator's presence channels need the
 * app's secret to sign the join, and the secret cannot be in the page. A Vercel function
 * (and, under `pnpm dev`, the same handler mounted by vite.config.ts).
 *
 * Needs APINATOR_APP_ID and APINATOR_SECRET in the environment; the key defaults to the
 * public one the game ships with. Anyone who knows a room code may join it, so this checks
 * the shape of what it signs and nothing else.
 */
import { Apinator } from '@apinator/server';

const ROOM_CHANNEL = /^presence-tv-[a-z0-9-]{1,32}$/;
/** Apinator's ids look like `node-eu-apinator-dp-eu-1.1144505`: not Pusher's bare digits. */
const SOCKET_ID = /^[A-Za-z0-9._-]{1,128}$/;
const USER_ID = /^[a-z0-9]{6,32}$/;
const MAX_NAME_LENGTH = 20;

export interface AuthRequest {
  method?: string;
  url?: string;
  body?: unknown;
}
export interface AuthResponse {
  status(code: number): AuthResponse;
  setHeader(name: string, value: string): unknown;
  json(body: unknown): unknown;
}
export interface Signer {
  authenticateChannel(socketId: string, channel: string, channelData?: string): { auth: string; channel_data?: string };
}

function cleanName(value: string | null): string {
  // eslint-disable-next-line no-control-regex
  const name = (value ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH);
  return name || 'Guest';
}

/** The body the SDK posts is JSON, or form-encoded under authEncoding: 'form'; either may
 * arrive already parsed or as text. */
function fieldsOf(body: unknown): Record<string, unknown> {
  if (body && typeof body === 'object') return body as Record<string, unknown>;
  if (typeof body !== 'string') return {};
  try {
    return JSON.parse(body) as Record<string, unknown>;
  } catch {
    return Object.fromEntries(new URLSearchParams(body));
  }
}

/** The response for one auth request: a status and a body. Pure of the HTTP framework. */
export function authorize(request: AuthRequest, signer: Signer): { status: number; body: unknown } {
  if (request.method !== 'POST') return { status: 405, body: { error: 'POST only' } };
  const { socket_id: socketId, channel_name: channel } = fieldsOf(request.body);
  if (typeof socketId !== 'string' || !SOCKET_ID.test(socketId)) return { status: 400, body: { error: 'bad socket' } };
  if (typeof channel !== 'string' || !ROOM_CHANNEL.test(channel)) return { status: 403, body: { error: 'not a room' } };
  const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
  const userId = query.get('uid') ?? '';
  if (!USER_ID.test(userId)) return { status: 400, body: { error: 'bad user' } };
  const channelData = JSON.stringify({ user_id: userId, user_info: { name: cleanName(query.get('name')) } });
  return { status: 200, body: signer.authenticateChannel(socketId, channel, channelData) };
}

const DEFAULT_KEY = 'app_8ab6511499723ba27537e1adf63b181d4d4bfc3a';

export default function handler(request: AuthRequest, response: AuthResponse): void {
  const appId = process.env.APINATOR_APP_ID;
  const secret = process.env.APINATOR_SECRET;
  if (!appId || !secret) {
    response.status(503).json({ error: 'multiplayer is not configured: set APINATOR_APP_ID and APINATOR_SECRET' });
    return;
  }
  const signer = new Apinator({
    appId,
    key: process.env.APINATOR_KEY || process.env.VITE_APINATOR_APP_KEY || DEFAULT_KEY,
    secret,
    cluster: process.env.APINATOR_CLUSTER || process.env.VITE_APINATOR_CLUSTER || 'eu',
  });
  const { status, body } = authorize(request, signer);
  response.setHeader('Cache-Control', 'no-store');
  response.status(status).json(body);
}
