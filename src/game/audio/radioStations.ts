/** The radio's dial: what each station is called, what it plays and what plays it. */
import { DANCE_TRACKS, NIGHT_TRACKS, SLOW_TRACKS, type RadioTrack } from './radioSongs';
import { createSatiePiano } from './satiePiano';
import { SATIE_TRACKS } from './satieMusic';
import { createSynthBand, type RadioVoice } from './synthBand';

export const RADIO_STATION_IDS = ['klaver', 'natt', 'regn', 'puls'] as const;
export type RadioStationId = (typeof RADIO_STATION_IDS)[number];

export interface RadioStation {
  name: string;
  /** Megahertz, as the dial shows it; the stations are in its order. */
  frequency: string;
  /** What it plays, in a couple of words. */
  plays: string;
  tracks: readonly RadioTrack[];
  createVoice: (context: BaseAudioContext) => RadioVoice;
}

export const RADIO_STATIONS: Readonly<Record<RadioStationId, RadioStation>> = {
  klaver: { name: 'Klaver', frequency: '88.8', plays: 'Quiet piano', tracks: SATIE_TRACKS, createVoice: createSatiePiano },
  natt: { name: 'Natt', frequency: '93.4', plays: 'Slow and floating', tracks: NIGHT_TRACKS, createVoice: createSynthBand },
  regn: { name: 'Regn', frequency: '98.1', plays: 'Mellow beats', tracks: SLOW_TRACKS, createVoice: createSynthBand },
  puls: { name: 'Puls', frequency: '104.7', plays: 'Dance music', tracks: DANCE_TRACKS, createVoice: createSynthBand },
};

/** What a new game opens to, and where the dial stands until it is turned. */
export const OPENING_STATION: RadioStationId = 'klaver';

export function isRadioStationId(value: unknown): value is RadioStationId {
  return RADIO_STATION_IDS.includes(value as RadioStationId);
}

/** The station `steps` along the dial, round from one end to the other. */
export function stationAlong(from: RadioStationId, steps: number): RadioStationId {
  const count = RADIO_STATION_IDS.length;
  return RADIO_STATION_IDS[(((RADIO_STATION_IDS.indexOf(from) + steps) % count) + count) % count];
}

export function stationLabel(id: RadioStationId): string {
  return `${RADIO_STATIONS[id].name} ${RADIO_STATIONS[id].frequency}`;
}
