/**
 * The sound of rain, made in the browser as the fight's sounds are (combatSounds.ts): one
 * loop of noise through two bands, the hiss of drops on the street and the low drumming
 * under it. Under a roof the hiss goes and the drumming stays, which is what a roof does.
 *
 * Nothing is made until it first rains with the context running, and nothing plays, not even
 * silence, once it has stopped.
 */
import type { SoundContext } from './combatSounds';

/** Under the music and the fight: it goes on for minutes. */
export const RAIN_VOLUME = 0.16;
/** The bands' levels, in the open and under a roof. */
export const RAIN_BANDS = {
  open: { hiss: 0.5, drum: 0.6 },
  sheltered: { hiss: 0.03, drum: 0.75 },
} as const;
/** Seconds a change takes, near enough: a step through a door, not a cut. */
const EASE = 0.35;
/** Long enough that nobody hears it come round. */
const LOOP_SECONDS = 5;

export interface RainSound {
  /** `amount` is 0 none .. 1 pouring. */
  set(amount: number, sheltered: boolean): void;
  setEnabled(on: boolean): void;
  /** From a press anywhere: makes the context, or lets a suspended one run. */
  unlock(): void;
  dispose(): void;
}

function defaultContext(): SoundContext | null {
  const Context = typeof window === 'undefined'
    ? undefined
    : window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Context) return null;
  try {
    return new Context();
  } catch {
    return null;
  }
}

export function createRainSound({
  createContext = defaultContext,
  random = Math.random,
}: { createContext?: () => SoundContext | null; random?: () => number } = {}): RainSound {
  let context: SoundContext | null = null;
  let contextTried = false;
  let playing: { source: AudioBufferSourceNode; master: GainNode; hiss: GainNode; drum: GainNode } | null = null;
  let amount = 0;
  let sheltered = false;
  let enabled = true;

  const start = (live: SoundContext) => {
    const length = Math.round(live.sampleRate * LOOP_SECONDS);
    const buffer = live.createBuffer(1, length, live.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) samples[i] = random() * 2 - 1;
    const source = live.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const master = live.createGain();
    master.gain.value = 0;
    master.connect(live.destination);
    const band = (type: BiquadFilterType, frequency: number) => {
      const filter = live.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = 0.5;
      const gain = live.createGain();
      gain.gain.value = 0;
      source.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      return gain;
    };
    playing = { source, master, hiss: band('bandpass', 4200), drum: band('lowpass', 520) };
    source.start();
  };

  const stop = () => {
    if (!playing) return;
    playing.source.stop();
    playing.source.disconnect();
    playing.master.disconnect();
    playing = null;
  };

  const apply = () => {
    if (!context || context.state !== 'running') return;
    const level = enabled ? amount : 0;
    if (level <= 0) {
      stop();
      return;
    }
    if (!playing) start(context);
    const bands = sheltered ? RAIN_BANDS.sheltered : RAIN_BANDS.open;
    const now = context.currentTime;
    playing!.master.gain.setTargetAtTime(RAIN_VOLUME * level, now, EASE);
    playing!.hiss.gain.setTargetAtTime(bands.hiss, now, EASE);
    playing!.drum.gain.setTargetAtTime(bands.drum, now, EASE);
  };

  return {
    set(nextAmount, nextSheltered) {
      amount = nextAmount;
      sheltered = nextSheltered;
      apply();
    },
    setEnabled(on) {
      enabled = on;
      apply();
    },
    unlock() {
      if (!contextTried) {
        contextTried = true;
        context = createContext();
      }
      if (context?.state === 'suspended') context.resume().then(apply, () => {});
      else apply();
    },
    dispose() {
      stop();
      context = null;
    },
  };
}
