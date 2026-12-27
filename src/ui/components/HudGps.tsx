import type { Ref } from 'react';

import { GPS_PIXELS } from '@/game/gps/gpsScreen';
import './gps.css';

/**
 * The GPS on screen: the small map and what it leads to. Only the empty device is React's;
 * the runtime draws the map and writes the words (game/gps/gpsScreen.ts). Pressing it opens
 * where it is set.
 */
export function HudGps({ ref, shown, onOpen }: {
  ref: Ref<HTMLButtonElement>; shown: boolean; onOpen: (button: HTMLElement) => void;
}) {
  return (
    <button ref={ref} type="button" className="hud-gps" hidden={!shown} aria-label="Open GPS" onClick={(event) => onOpen(event.currentTarget)}>
      <canvas data-gps-map="" width={GPS_PIXELS} height={GPS_PIXELS} aria-hidden="true" />
      <strong data-gps-name="" aria-hidden="true" />
      <span data-gps-note="" aria-hidden="true" />
    </button>
  );
}
