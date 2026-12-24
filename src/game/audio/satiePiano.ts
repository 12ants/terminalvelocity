/**
 * A felt piano in Web Audio: the voice the Satie scores (satieScores.ts) are played on.
 *
 * Ported from the 12ants/satie repository's PianoSynth (src/audio/pianoSynth.ts): each
 * note is a triangle fundamental with a detuned octave and twelfth that die away faster
 * than it does, a soft hammer thump, a pan by register as if sat at the keyboard, a
 * lowpass for the felt, and a synthetic salon reverb. Its rain and record-crackle layers
 * and its analyser stayed behind: the game has its own sound of a city, and nothing here
 * draws a visualiser.
 *
 * Built on a context the caller owns, so it stays out of the way until something is played
 * and costs nothing in a test environment without Web Audio.
 */

import type { RadioVoice } from './synthBand';

const NOTE_TO_SEMITONE: Readonly<Record<string, number>> = {
  C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6,
  G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11,
};

/** 'F#4' to hertz, equal temperament on A4 = 440. An unreadable pitch is A4. */
export function noteToFrequency(note: string): number {
  const match = /^([A-G][#b]?)(-?\d+)$/.exec(note);
  if (!match) return 440;
  const semitone = NOTE_TO_SEMITONE[match[1]] ?? 9;
  const midi = (Number(match[2]) + 1) * 12 + semitone;
  return 440 * 2 ** ((midi - 69) / 12);
}

/** Where a note sits left to right, -0.6..0.6, by its octave round middle C. */
export function notePan(note: string): number {
  const match = /(-?\d+)$/.exec(note);
  const octave = match ? Number(match[1]) : 4;
  return Math.max(-0.6, Math.min(0.6, (octave - 4) * 0.22));
}

/** The felt's lowpass, hertz: the satie app's dampened setting, the softer of its two. */
const FELT_CUTOFF = 1100;
const REVERB_SECONDS = 3.2;
const REVERB_DECAY = 2;
const REVERB_LEVEL = 0.35;

/** Kept per context: the radio makes a piano for every song it leaves early, and filling
 * six seconds of noise each time is a dropped frame. */
const impulses = new WeakMap<BaseAudioContext, AudioBuffer>();

/** A stereo impulse of decaying noise: the salon, without a recording of one. */
function reverbImpulse(context: BaseAudioContext): AudioBuffer {
  const cached = impulses.get(context);
  if (cached) return cached;
  const length = Math.floor(context.sampleRate * REVERB_SECONDS);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let index = 0; index < length; index += 1) {
      data[index] = (Math.random() * 2 - 1) * Math.exp(-(index / length) * REVERB_DECAY);
    }
  }
  impulses.set(context, impulse);
  return impulse;
}

export function createSatiePiano(context: BaseAudioContext): RadioVoice {
  const output = context.createGain();
  const felt = context.createBiquadFilter();
  felt.type = 'lowpass';
  felt.frequency.value = FELT_CUTOFF;
  felt.Q.value = 0.7;
  const reverb = context.createConvolver();
  reverb.buffer = reverbImpulse(context);
  const wet = context.createGain();
  wet.gain.value = REVERB_LEVEL;
  felt.connect(output);
  felt.connect(reverb);
  reverb.connect(wet);
  wet.connect(output);

  return {
    output,
    play(note, velocity, duration, start) {
      const frequency = noteToFrequency(note);
      // The tail rings on past the written length, as a struck string does.
      const decay = Math.max(duration, 2.5);
      const voice = context.createGain();
      voice.gain.setValueAtTime(0.0001, start);
      voice.gain.linearRampToValueAtTime(velocity * 0.42, start + 0.015);
      voice.gain.exponentialRampToValueAtTime(0.0001, start + decay);

      const partial = (type: OscillatorType, ratio: number, level: number, fade: number) => {
        const oscillator = context.createOscillator();
        oscillator.type = type;
        oscillator.frequency.setValueAtTime(frequency * ratio, start);
        const gain = context.createGain();
        gain.gain.setValueAtTime(level, start);
        if (fade < 1) gain.gain.exponentialRampToValueAtTime(0.0001, start + decay * fade);
        oscillator.connect(gain);
        gain.connect(voice);
        oscillator.start(start);
        oscillator.stop(start + decay);
      };
      partial('triangle', 1, 1, 1);
      partial('sine', 2.001, 0.35, 0.5);
      partial('sine', 3.002, 0.12, 0.35);

      // The hammer's felt landing on the string.
      const thump = context.createOscillator();
      thump.frequency.setValueAtTime(65, start);
      thump.frequency.exponentialRampToValueAtTime(30, start + 0.04);
      const thumpGain = context.createGain();
      thumpGain.gain.setValueAtTime(velocity * 0.15, start);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, start + 0.04);
      thump.connect(thumpGain);
      thumpGain.connect(voice);
      thump.start(start);
      thump.stop(start + 0.05);

      if (typeof context.createStereoPanner === 'function') {
        const pan = context.createStereoPanner();
        pan.pan.setValueAtTime(notePan(note), start);
        voice.connect(pan);
        pan.connect(felt);
      } else {
        voice.connect(felt);
      }
    },
  };
}
