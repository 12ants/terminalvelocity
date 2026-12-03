/** A 0-24 hour value as HH:MM, wrapping anything outside that range back into it. */
export function formatClock(hours: number): string {
  const wrapped = ((hours % 24) + 24) % 24;
  let h = Math.floor(wrapped);
  let m = Math.round((wrapped - h) * 60);
  // The minutes can round up to 60 (e.g. 23.999h is 23:59.64); carry it into the hour
  // rather than printing "23:00" for a time that is really midnight.
  if (m === 60) {
    h = (h + 1) % 24;
    m = 0;
  }
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}