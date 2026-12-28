/**
 * The fight's sounds, made in the browser rather than loaded: a shot is a burst of
 * filtered noise over a falling thump, an enemy going down a square-wave drop, and so on.
 * Nothing to fetch, nothing to decode, and the enemies they belong to are not realistic
 * either.
 *
 * Each sound is a recipe (COMBAT_SOUNDS): layers of noise or tone, each with a pitch or a
 * filter that sweeps and an envelope that decays. The table is plain data, so what each
 * sound is can be read and tested without an audio context; `createCombatSounds` is the
 * only part that touches Web Audio.
 *
 * The context is made on the first press anywhere (unlock), as the music's is: a browser
 * starts one made earlier suspended, and the first shot would be silent.
 */

export type CombatSound =
  | 'pistol'
  | 'shotgun'
  | 'rifle'
  | 'sniper'
  | 'rocket'
  | 'explosion'
  | 'chainsaw'
  | 'grind'
  | 'swing'
  | 'thud'
  | 'hit'
  | 'kill'
  | 'break'
  | 'wreck'
  | 'hurt'
  | 'down'
  | 'empty'
  | 'pickup'
  | 'groan'
  | 'shriek'
  | 'growl'
  | 'breath'
  | 'mumble'
  | 'clack'
  | 'stomp'
  | 'wail';

interface Sweep {
  from: number;
  to: number;
}

interface Layer {
  source: 'noise' | OscillatorType;
  /** Hz of a tone, swept over the layer's length. Ignored for noise. */
  pitch?: Sweep;
  /** A filter over the layer, its cutoff or centre swept over the layer's length. */
  filter?: { type: BiquadFilterType; frequency: Sweep; q?: number };
  /** Peak level, 0..1, before the master volume. */
  gain: number;
  /** Seconds after the sound starts that this layer starts. */
  delay?: number;
  /** Seconds to the peak, then an exponential fall over `length`. */
  attack?: number;
  length: number;
}

export interface CombatSoundRecipe {
  layers: Layer[];
}

/** What is heard a street away: horses, deer and gulls take fright at it. */
export const LOUD_SOUNDS: ReadonlySet<CombatSound> = new Set<CombatSound>([
  'pistol', 'shotgun', 'rifle', 'sniper', 'rocket', 'explosion', 'chainsaw',
]);

export const COMBAT_SOUNDS: Record<CombatSound, CombatSoundRecipe> = {
  // A crack of bright noise over a short low thump.
  pistol: {
    layers: [
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 2400, to: 900 }, q: 0.8 }, gain: 0.9, length: 0.12 },
      { source: 'sine', pitch: { from: 160, to: 55 }, gain: 0.7, length: 0.09 },
    ],
  },
  // Heavier and longer, lower, with a tail.
  shotgun: {
    layers: [
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 3200, to: 400 } }, gain: 1, length: 0.32 },
      { source: 'sine', pitch: { from: 120, to: 40 }, gain: 0.9, length: 0.18 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 700, to: 300 }, q: 1.2 }, gain: 0.25, delay: 0.08, length: 0.45 },
    ],
  },
  // Shorter than the pistol's and drier, for ten of them a second.
  rifle: {
    layers: [
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 1900, to: 700 }, q: 0.7 }, gain: 0.85, length: 0.09 },
      { source: 'sine', pitch: { from: 140, to: 60 }, gain: 0.65, length: 0.07 },
    ],
  },
  // A hard crack, and the street giving it back.
  sniper: {
    layers: [
      { source: 'noise', filter: { type: 'highpass', frequency: { from: 1500, to: 500 } }, gain: 1, length: 0.12 },
      { source: 'sine', pitch: { from: 130, to: 32 }, gain: 1, length: 0.3 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 900, to: 220 }, q: 0.8 }, gain: 0.3, delay: 0.14, attack: 0.05, length: 0.8 },
    ],
  },
  // The bang of the charge, then the motor going away.
  rocket: {
    layers: [
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 2400, to: 500 } }, gain: 0.8, length: 0.2 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 1800, to: 380 }, q: 1.1 }, gain: 0.5, delay: 0.05, attack: 0.08, length: 0.85 },
    ],
  },
  // Deeper and longer than anything else in the street.
  explosion: {
    layers: [
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 4200, to: 90 } }, gain: 1, length: 1.3 },
      { source: 'sine', pitch: { from: 75, to: 24 }, gain: 1, length: 0.9 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 2600, to: 900 }, q: 0.8 }, gain: 0.35, length: 0.18 },
    ],
  },
  // One tenth of a second of a two-stroke at full throttle, overlapping the next so that a
  // held trigger is one engine.
  chainsaw: {
    layers: [
      { source: 'sawtooth', pitch: { from: 128, to: 118 }, filter: { type: 'lowpass', frequency: { from: 1900, to: 1500 } }, gain: 0.32, attack: 0.02, length: 0.2 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 2600, to: 2300 }, q: 1.4 }, gain: 0.16, attack: 0.02, length: 0.18 },
    ],
  },
  // Its teeth in something.
  grind: {
    layers: [
      { source: 'sawtooth', pitch: { from: 92, to: 78 }, filter: { type: 'bandpass', frequency: { from: 1100, to: 700 }, q: 1.6 }, gain: 0.4, attack: 0.01, length: 0.14 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 3400, to: 1700 }, q: 1 }, gain: 0.35, attack: 0.01, length: 0.12 },
    ],
  },
  // Air: a band of noise sweeping up as the bar comes through.
  swing: {
    layers: [
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 500, to: 2200 }, q: 2.5 }, gain: 0.35, attack: 0.08, length: 0.16 },
    ],
  },
  // The bar landing on something solid.
  thud: {
    layers: [
      { source: 'sine', pitch: { from: 110, to: 45 }, gain: 0.8, length: 0.14 },
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 1800, to: 300 } }, gain: 0.4, length: 0.06 },
    ],
  },
  // An enemy hit: a short square blip.
  hit: {
    layers: [{ source: 'square', pitch: { from: 260, to: 140 }, filter: { type: 'lowpass', frequency: { from: 2000, to: 800 } }, gain: 0.3, length: 0.07 }],
  },
  // An enemy going down: a falling square, and a crumple of noise.
  kill: {
    layers: [
      { source: 'square', pitch: { from: 360, to: 50 }, filter: { type: 'lowpass', frequency: { from: 2400, to: 400 } }, gain: 0.35, length: 0.38 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 900, to: 200 }, q: 1 }, gain: 0.3, delay: 0.05, length: 0.25 },
    ],
  },
  // Street furniture torn loose: a metallic clang and the crash after it.
  break: {
    layers: [
      { source: 'triangle', pitch: { from: 620, to: 540 }, gain: 0.35, length: 0.5 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 1400, to: 500 }, q: 0.9 }, gain: 0.6, length: 0.4 },
    ],
  },
  // A vehicle going up: a long low roar.
  wreck: {
    layers: [
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 2600, to: 150 } }, gain: 1, length: 1.1 },
      { source: 'sine', pitch: { from: 90, to: 28 }, gain: 1, length: 0.7 },
    ],
  },
  // The walker hit: a dull low grunt.
  hurt: {
    layers: [{ source: 'sawtooth', pitch: { from: 170, to: 95 }, filter: { type: 'lowpass', frequency: { from: 900, to: 400 } }, gain: 0.35, length: 0.18 }],
  },
  // An empty gun: the hammer falling on nothing, a dry click.
  empty: {
    layers: [{ source: 'noise', filter: { type: 'highpass', frequency: { from: 3000, to: 2000 } }, gain: 0.5, length: 0.03 }],
  },
  // Something picked up: two quick rising notes.
  pickup: {
    layers: [
      { source: 'triangle', pitch: { from: 660, to: 680 }, gain: 0.3, length: 0.06 },
      { source: 'triangle', pitch: { from: 880, to: 900 }, gain: 0.3, delay: 0.06, length: 0.08 },
    ],
  },
  // A zombie near by: a low open throat, falling away.
  groan: {
    layers: [
      { source: 'sawtooth', pitch: { from: 92, to: 64 }, filter: { type: 'bandpass', frequency: { from: 320, to: 620 }, q: 2.2 }, gain: 0.4, attack: 0.3, length: 1 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 500, to: 260 }, q: 1.4 }, gain: 0.08, attack: 0.25, length: 0.7 },
    ],
  },
  // A stalker breaking cover: a thin rising scream over its breath.
  shriek: {
    layers: [
      { source: 'sawtooth', pitch: { from: 520, to: 1350 }, filter: { type: 'bandpass', frequency: { from: 1200, to: 2600 }, q: 3 }, gain: 0.3, attack: 0.05, length: 0.55 },
      { source: 'noise', filter: { type: 'highpass', frequency: { from: 1800, to: 3600 } }, gain: 0.18, attack: 0.08, length: 0.6 },
    ],
  },
  // A wolf coming: a short rough growl.
  growl: {
    layers: [
      { source: 'sawtooth', pitch: { from: 78, to: 110 }, filter: { type: 'lowpass', frequency: { from: 500, to: 900 } }, gain: 0.4, attack: 0.08, length: 0.5 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 700, to: 400 }, q: 1.5 }, gain: 0.15, attack: 0.08, length: 0.45 },
    ],
  },
  // A hazmat man who has seen the walker: one breath drawn in through the mask, and let out.
  breath: {
    layers: [
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 900, to: 1700 }, q: 3 }, gain: 0.4, attack: 0.3, length: 0.5 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 620, to: 330 }, q: 2.5 }, gain: 0.5, attack: 0.12, delay: 0.55, length: 0.75 },
    ],
  },
  // Office rat droning on about Q3 deliverables: low nasal formant hum.
  mumble: {
    layers: [
      { source: 'sawtooth', pitch: { from: 125, to: 112 }, filter: { type: 'bandpass', frequency: { from: 520, to: 420 }, q: 3.5 }, gain: 0.22, attack: 0.06, length: 0.45 },
      { source: 'triangle', pitch: { from: 118, to: 105 }, filter: { type: 'lowpass', frequency: { from: 600, to: 380 } }, gain: 0.16, delay: 0.12, length: 0.35 },
    ],
  },
  // Power walker double trekking-pole clack and shove.
  clack: {
    layers: [
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 3200, to: 1800 }, q: 4 }, gain: 0.55, length: 0.05 },
      { source: 'noise', filter: { type: 'bandpass', frequency: { from: 2900, to: 1500 }, q: 4 }, gain: 0.5, delay: 0.06, length: 0.05 },
    ],
  },
  // Giant Man Baby tantrum stomp: deep sub-bass tarmac thud + rubble crack.
  stomp: {
    layers: [
      { source: 'sine', pitch: { from: 95, to: 26 }, gain: 1, length: 0.42 },
      { source: 'noise', filter: { type: 'lowpass', frequency: { from: 900, to: 180 } }, gain: 0.75, length: 0.34 },
    ],
  },
  // Giant Man Baby pathetic meltdown wail: warbling sawtooth cry.
  wail: {
    layers: [
      { source: 'sawtooth', pitch: { from: 390, to: 270 }, filter: { type: 'bandpass', frequency: { from: 1100, to: 650 }, q: 2.2 }, gain: 0.5, attack: 0.08, length: 0.7 },
      { source: 'triangle', pitch: { from: 510, to: 340 }, gain: 0.35, delay: 0.15, length: 0.55 },
    ],
  },
  // Knocked flat: the grunt, longer and lower, and a fall.
  down: {
    layers: [
      { source: 'sawtooth', pitch: { from: 150, to: 50 }, filter: { type: 'lowpass', frequency: { from: 800, to: 200 } }, gain: 0.45, length: 0.6 },
      { source: 'sine', pitch: { from: 80, to: 30 }, gain: 0.8, delay: 0.25, length: 0.3 },
    ],
  },
};

/** The fight under the music, not over it: the music plays at half. */
export const COMBAT_SOUND_VOLUME = 0.35;
/** Seconds of noise in the shared buffer every noise layer plays a slice of. */
const NOISE_SECONDS = 1;
/** The level an exponential fall ends on: as near silent as a ramp to zero, which an
 * exponential ramp cannot reach. */
const SILENT = 0.0001;

/** The slice of Web Audio the sounds need, so a test can stand in for it. */
export interface SoundContext {
  readonly currentTime: number;
  readonly state: string;
  readonly sampleRate: number;
  readonly destination: AudioNode;
  resume(): Promise<void>;
  createGain(): GainNode;
  createOscillator(): OscillatorNode;
  createBiquadFilter(): BiquadFilterNode;
  createBufferSource(): AudioBufferSourceNode;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBuffer;
}

export interface CombatSounds {
  play(sound: CombatSound): void;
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

/** The longest any layer of a recipe rings, seconds, from the sound's start. */
export function recipeLength(recipe: CombatSoundRecipe): number {
  return Math.max(...recipe.layers.map((layer) => (layer.delay ?? 0) + (layer.attack ?? 0) + layer.length));
}

export function createCombatSounds({
  createContext = defaultContext,
  random = Math.random,
}: { createContext?: () => SoundContext | null; random?: () => number } = {}): CombatSounds {
  let context: SoundContext | null = null;
  let contextTried = false;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let enabled = true;

  const ensureContext = (): SoundContext | null => {
    if (contextTried) return context;
    contextTried = true;
    context = createContext();
    if (!context) return null;
    master = context.createGain();
    master.gain.value = COMBAT_SOUND_VOLUME;
    master.connect(context.destination);
    const length = Math.round(context.sampleRate * NOISE_SECONDS);
    noise = context.createBuffer(1, length, context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < length; i += 1) samples[i] = random() * 2 - 1;
    return context;
  };

  const playLayer = (live: SoundContext, out: GainNode, layer: Layer, start: number) => {
    const begin = start + (layer.delay ?? 0);
    const attack = layer.attack ?? 0.002;
    const end = begin + attack + layer.length;
    const envelope = live.createGain();
    envelope.gain.setValueAtTime(SILENT, begin);
    envelope.gain.exponentialRampToValueAtTime(layer.gain, begin + attack);
    envelope.gain.exponentialRampToValueAtTime(SILENT, end);
    envelope.connect(out);

    let input: AudioNode = envelope;
    if (layer.filter) {
      const filter = live.createBiquadFilter();
      filter.type = layer.filter.type;
      filter.Q.value = layer.filter.q ?? 0.7;
      filter.frequency.setValueAtTime(layer.filter.frequency.from, begin);
      filter.frequency.exponentialRampToValueAtTime(layer.filter.frequency.to, end);
      filter.connect(envelope);
      input = filter;
    }

    if (layer.source === 'noise') {
      const source = live.createBufferSource();
      source.buffer = noise;
      source.connect(input);
      // A different stretch of the buffer each time, so two shots are not one recording.
      const offset = random() * Math.max(0, NOISE_SECONDS - layer.length - attack);
      source.start(begin, offset, end - begin);
      return;
    }
    const tone = live.createOscillator();
    tone.type = layer.source;
    const pitch = layer.pitch ?? { from: 220, to: 220 };
    tone.frequency.setValueAtTime(pitch.from, begin);
    tone.frequency.exponentialRampToValueAtTime(pitch.to, end);
    tone.connect(input);
    tone.start(begin);
    tone.stop(end + 0.01);
  };

  return {
    play(sound) {
      if (!enabled || !context || !master || context.state !== 'running') return;
      const start = context.currentTime;
      for (const layer of COMBAT_SOUNDS[sound].layers) playLayer(context, master, layer, start);
    },
    setEnabled(on) {
      enabled = on;
    },
    unlock() {
      const live = ensureContext();
      if (live?.state === 'suspended') live.resume().catch(() => {});
    },
    dispose() {
      master?.disconnect();
      master = null;
      context = null;
    },
  };
}
