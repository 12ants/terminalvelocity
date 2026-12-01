/**
 * The developer-surface gate: an opt-in URL parameter, in the same shape as
 * `?perfCapture=1` (see performance/installPerformanceBridge.ts) — one existing
 * precedent for a URL-gated developer affordance is worth matching rather than
 * inventing a second convention next to it.
 *
 * A normal load never sees this parameter. Dev mode can also be switched from the HUD
 * (and is remembered in the user settings); the parameter switches it on at load
 * whatever was saved, which is what a link to a debugging session should do.
 */
export const DEV_MODE_QUERY_PARAMETER = 'dev';

export function isDevModeRequested(search: string): boolean {
  return new URLSearchParams(search).get(DEV_MODE_QUERY_PARAMETER) === '1';
}

/**
 * Whether dev mode is on right now: switched from the HUD as well as opened by the URL
 * parameter, so it can change at any moment. Held here rather than threaded through as a
 * React value because what reads it is long-lived (the runtime's mount effect, App's
 * runtime callbacks and its one-second ticker): keyed on the value, switching dev mode
 * tore the whole runtime down and built it again.
 */
let devModeEnabled = false;

export function isDevModeEnabled(): boolean {
  return devModeEnabled;
}

export function setDevModeEnabled(enabled: boolean): void {
  devModeEnabled = enabled;
}
