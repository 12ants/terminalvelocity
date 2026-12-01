/**
 * A dev-only, in-memory event log: a capped ring buffer plus a console
 * interceptor, both installed only when `?dev=1` is present (see App.tsx's
 * useEffect around devMode). Module-level rather than React state so the
 * console wrapper can push into it without a component in scope.
 */
type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** What a system log entry is about: the world being built, the world being fetched, the
 * frame's quality and shaders, and what the player is doing. */
export type SystemLogCategory = 'build' | 'stream' | 'render' | 'game';

export interface LogEntry {
  id: number;
  timestampMs: number;
  level: LogLevel;
  category: string;
  message: string;
}

/** Room for a few minutes of system logging on top of the warnings, which it would otherwise
 * push out of a 500-entry buffer during one drive across town. */
const CAPACITY = 1_000;
let entries: LogEntry[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function pushLog(level: LogLevel, category: string, message: string): void {
  const next = [...entries, { id: nextId, timestampMs: Date.now(), level, category, message }];
  nextId += 1;
  entries = next.length > CAPACITY ? next.slice(next.length - CAPACITY) : next;
  notify();
}

let systemLogging = false;

/**
 * Turns the verbose system log on or off: what is being fetched, built, compiled and
 * swapped in, and what the player is doing, as it happens. Off, logSystem costs a call and a
 * branch, and the callers that would have to build a message first ask isSystemLogging.
 */
export function setSystemLogging(on: boolean): void {
  if (systemLogging === on) return;
  systemLogging = on;
  pushLog('debug', 'game', `system log ${on ? 'on' : 'off'}`);
}

export function isSystemLogging(): boolean {
  return systemLogging;
}

/** One system log entry, kept only while the system log is on. */
export function logSystem(category: SystemLogCategory, message: string): void {
  if (systemLogging) pushLog('debug', category, message);
}

export function getLog(): readonly LogEntry[] {
  return entries;
}

export function clearLog(): void {
  entries = [];
  notify();
}

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let consoleCaptureDispose: (() => void) | null = null;

/** Guarded against double-install: App.tsx's devMode effect can re-run in
 * StrictMode's dev double-invoke, and a second wrap must not wrap the wrapper. */
export function installConsoleCapture(): () => void {
  if (consoleCaptureDispose) return () => {};
  const originalWarn = console.warn;
  const originalError = console.error;
  console.warn = (...args: unknown[]) => {
    pushLog('warn', 'console', args.map(String).join(' '));
    originalWarn.apply(console, args);
  };
  console.error = (...args: unknown[]) => {
    pushLog('error', 'console', args.map(String).join(' '));
    originalError.apply(console, args);
  };
  consoleCaptureDispose = () => {
    console.warn = originalWarn;
    console.error = originalError;
    consoleCaptureDispose = null;
  };
  return consoleCaptureDispose;
}
