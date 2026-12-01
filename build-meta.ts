/** `2026-09-04 18:32:07 +02:00` — sortable, unambiguous, and readable at a glance. Local
 * time with the offset spelled out, not UTC: the person reading it is comparing against the
 * clock on their own wall. */
export function formatStamp(date: Date): string {
  const pad = (value: number, width = 2) => String(Math.floor(Math.abs(value))).padStart(width, '0');
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes < 0 ? '-' : '+';
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + ` ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    + ` ${sign}${pad(offsetMinutes / 60)}:${pad(offsetMinutes % 60)}`;
}

/**
 * Shared `define` block for the build's identity, injected as the global `__BUILD_TIME__`
 * the loading screen shows so a glance tells you whether what is running is what you last
 * built. Used by both vite.config.ts and vitest.config.ts so the two resolve identically.
 */
export function buildDefine(): Record<string, string> {
  return {
    __BUILD_TIME__: JSON.stringify(formatStamp(new Date())),
  };
}
