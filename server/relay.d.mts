/** Types for relay.mjs, so the tests that start it are type-checked. */
export const PROTOCOL_VERSION: number;
export const MAX_ROOM_PEERS: number;
export function normalizeRoom(value: unknown): string | null;
export function sanitizeName(value: unknown): string;
export function sanitizeState(value: unknown): {
  lng: number; lat: number; y: number; h: number; m: string; k: string | null;
} | null;
export interface Relay {
  port: number;
  roomSizes(): Map<string, number>;
  close(): Promise<void>;
}
export function startRelay(options?: { port?: number; host?: string; log?: (line: string) => void }): Promise<Relay>;
