/**
 * The band behind the radio's written songs (radioSongs.ts): drums, bass, chords and tunes
 * made in Web Audio as satiePiano.ts makes its piano, with no samples to download.
 *
 * Built on a context the caller owns. Every voice stops its own oscillators, so a song
 * leaves nothing running behind it.
 */
import type { Instrument } from './radioSongs';
import { noteToFrequency } from './satiePiano';

/** Anything the radio can play a score on. */
export interface RadioVoice {
  /** Where the sound comes out, for the caller to route to its own gain. */
  output: GainNode;
  /** Strikes `note` at context time `start`. */
  play(note: string, velocity: number, duration: number, start: number, instrument?: Instrument): void;
}

const NOISE_SECONDS = 1;
const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

function noiseBuffer(context: BaseAudioContext): AudioBuffer {
  const cached = noiseBuffers.get(context);
  if (cached) return cached;
  const buffer = context.createBuffer(1, Math.floor(context.sampleRate * NOISE_SECONDS), context.sampleRate);
  const data = buffer.getChannelData(0);
  for (let index = 0; index < data.length; index += 1) data[index] = Math.random() * 2 - 1;
  noiseBuffers.set(context, buffer);
  return buffer;
}

/** The echo under the tunes, seconds and how much of each comes round again. */
const ECHO_SECONDS = 0.36;
const ECHO_FEEDBACK = 0.34;
const ECHO_LEVEL = 0.28;
/** Down to about the piano's loudness, so turning the dial does not make the player jump:
 * the beats measured 14 dB over it at full level, and peaked past what a speaker takes. */
const BAND_LEVEL = 0.4;

export function createSynthBand(context: BaseAudioContext): RadioVoice {
  const output = context.createGain();
  output.gain.value = BAND_LEVEL;
  // Kick, bass and a five-note chord land together on the beat; without this they clip.
  const squeeze = context.createDynamicsCompressor();
  squeeze.threshold.value = -16;
  squeeze.ratio.value = 4;
  squeeze.attack.value = 0.004;
  squeeze.release.value = 0.16;
  squeeze.connect(output);
  const echo = context.createDelay(1);
  echo.delayTime.value = ECHO_SECONDS;
  const feedback = context.createGain();
  feedback.gain.value = ECHO_FEEDBACK;
  const wet = context.createGain();
  wet.gain.value = ECHO_LEVEL;
  echo.connect(feedback);
  feedback.connect(echo);
  echo.connect(wet);
  wet.connect(squeeze);

  /** A gain that rises to `level`, holds, and is gone by `end`. */
  const envelope = (start: number, level: number, attack: number, end: number, sustainUntil = start + attack) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(level, start + attack);
    if (sustainUntil > start + attack) gain.gain.setValueAtTime(level, sustainUntil);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    return gain;
  };
  // One filter for each kind of sound rather than for each note: a dance song strikes some
  // twenty-five notes a second, and a filter apiece was most of what it cost to play.
  const filtered = (type: BiquadFilterType, frequency: number, q = 0.7, echoed = false) => {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = q;
    filter.connect(squeeze);
    if (echoed) filter.connect(echo);
    return filter;
  };
  const to = {
    snare: filtered('bandpass', 1900, 1),
    clap: filtered('bandpass', 1500, 1),
    hat: filtered('highpass', 7800, 1),
    openHat: filtered('highpass', 6800, 1),
    bass: filtered('lowpass', 420, 3),
    stab: filtered('lowpass', 1500, 1.5, true),
    pluck: filtered('lowpass', 2600, 0.7, true),
    pad: filtered('lowpass', 850),
  };
  const tone = (type: OscillatorType, frequency: number, start: number, end: number, out: AudioNode, detune = 0) => {
    const oscillator = context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.detune.value = detune;
    oscillator.connect(out);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
    return oscillator;
  };
  const noise = (out: AudioNode, level: number, start: number, length: number) => {
    const source = context.createBufferSource();
    source.buffer = noiseBuffer(context);
    const gain = envelope(start, level, 0.002, start + length);
    source.connect(gain);
    gain.connect(out);
    // A different stretch each time, or every hat is the same click.
    source.start(start, Math.random() * (NOISE_SECONDS - 0.4));
    source.stop(start + length + 0.02);
  };

  return {
    output,
    play(note, velocity, duration, start, instrument = 'keys') {
      const frequency = noteToFrequency(note);
      switch (instrument) {
        case 'kick': {
          const gain = envelope(start, velocity * 0.8, 0.003, start + 0.3);
          const body = tone('sine', 140, start, start + 0.3, gain);
          body.frequency.exponentialRampToValueAtTime(46, start + 0.09);
          gain.connect(squeeze);
          break;
        }
        case 'snare': {
          noise(to.snare, velocity * 0.6, start, 0.18);
          const gain = envelope(start, velocity * 0.3, 0.002, start + 0.12);
          tone('triangle', 190, start, start + 0.12, gain);
          gain.connect(squeeze);
          break;
        }
        case 'clap':
          for (const late of [0, 0.011, 0.023]) noise(to.clap, velocity * 0.42, start + late, late ? 0.16 : 0.03);
          break;
        case 'hat': noise(to.hat, velocity * 0.4, start, 0.05); break;
        case 'openHat': noise(to.openHat, velocity * 0.32, start, 0.2); break;
        case 'bass': {
          const end = start + duration + 0.12;
          const gain = envelope(start, velocity * 0.42, 0.012, end, start + duration * 0.6);
          // The edge through the filter, the weight past it.
          tone('sawtooth', frequency, start, end, gain);
          gain.connect(to.bass);
          const weight = envelope(start, velocity * 0.42, 0.012, end, start + duration * 0.6);
          tone('sine', frequency, start, end, weight);
          weight.connect(squeeze);
          break;
        }
        case 'stab': {
          const end = start + duration + 0.1;
          const gain = envelope(start, velocity * 0.11, 0.004, end);
          for (const detune of [-9, 9]) tone('sawtooth', frequency, start, end, gain, detune);
          gain.connect(to.stab);
          break;
        }
        case 'pluck': {
          const end = start + duration + 0.12;
          const gain = envelope(start, velocity * 0.15, 0.004, end);
          tone('square', frequency, start, end, gain);
          gain.connect(to.pluck);
          break;
        }
        case 'pad': {
          const attack = Math.min(1.6, duration * 0.3);
          const end = start + duration;
          const gain = envelope(start, velocity * 0.1, attack, end, start + duration * 0.6);
          for (const detune of [-7, 6]) tone('sawtooth', frequency, start, end, gain, detune);
          gain.connect(to.pad);
          break;
        }
        case 'keys': {
          const end = start + Math.max(duration, 0.8);
          const gain = envelope(start, velocity * 0.22, 0.008, end);
          tone('sine', frequency, start, end, gain);
          const chime = envelope(start, 0.3, 0.004, start + 0.45);
          tone('sine', frequency * 4, start, start + 0.45, chime);
          chime.connect(gain);
          gain.connect(squeeze);
          break;
        }
        case 'bell': {
          const end = start + Math.max(duration, 1.2);
          const gain = envelope(start, velocity * 0.2, 0.006, end);
          tone('sine', frequency, start, end, gain);
          const glint = envelope(start, 0.35, 0.004, start + 0.5);
          tone('sine', frequency * 2.76, start, start + 0.5, glint);
          glint.connect(gain);
          gain.connect(squeeze);
          gain.connect(echo);
          break;
        }
      }
    },
  };
}

/** The hiss between two stations as the dial is turned: a third of a second. */
export function playTuningHiss(context: BaseAudioContext, destination: AudioNode, start: number): void {
  const source = context.createBufferSource();
  source.buffer = noiseBuffer(context);
  const filter = context.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(900, start);
  filter.frequency.linearRampToValueAtTime(2600, start + 0.3);
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(0.16, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(start);
  source.stop(start + 0.36);
}
