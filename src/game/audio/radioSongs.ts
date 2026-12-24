/**
 * The songs of the radio's band stations, written by rule rather than recorded: a chord
 * progression, a tempo and a seed make a drum part, a bass line, chords and a tune, laid out
 * in sections. Nothing is downloaded and nobody's rights are in it, so the radio plays
 * offline like the rest of the game.
 *
 * Pure: the same song comes out the same every time, so it can be known by its title. What
 * the notes sound like is synthBand.ts's.
 */

export type Instrument =
  | 'kick' | 'snare' | 'clap' | 'hat' | 'openHat'
  | 'bass' | 'stab' | 'pluck' | 'pad' | 'keys' | 'bell';

/** [pitch, start seconds, length seconds, velocity 0..1, instrument]. The piano's scores
 * leave the instrument out. A drum's pitch is ignored. */
export type RadioNote = readonly [pitch: string, time: number, duration: number, velocity: number, instrument?: Instrument];

export interface RadioTrack {
  title: string;
  seconds: number;
  /** Written out only when the track comes on. */
  score: () => readonly RadioNote[];
}

type Style = 'dance' | 'slow' | 'night';

interface Song {
  title: string;
  style: Style;
  bpm: number;
  /** The key, as the midi note of its bass. */
  root: number;
  /** A chord a bar (two bars in 'night'): semitones over the root, lowest first. */
  chords: readonly (readonly number[])[];
  bars: number;
  seed: number;
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToNote(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

/** mulberry32: small, and the same on every machine. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

const MIN9 = [0, 3, 7, 10, 14];
const over = (step: number, shape: readonly number[]) => shape.map((semitone) => semitone + step);

const DANCE_SONGS: readonly Song[] = [
  { title: 'Sista tunnelbanan', style: 'dance', bpm: 124, root: 33, bars: 96, seed: 11,
    chords: [MIN9, MIN9, over(-4, [0, 4, 7, 11]), over(-2, [0, 4, 7, 9])] },
  { title: 'Neon över Slussen', style: 'dance', bpm: 127, root: 30, bars: 96, seed: 23,
    chords: [MIN9, over(5, [0, 3, 7, 10]), over(-4, [0, 4, 7, 11]), over(3, [0, 4, 7])] },
  { title: 'Magasin 3', style: 'dance', bpm: 121, root: 36, bars: 88, seed: 37,
    chords: [[0, 3, 7, 10], [0, 3, 7, 10], over(5, [0, 3, 7, 10]), over(5, [0, 3, 7, 10])] },
  { title: 'Essingeleden 04:10', style: 'dance', bpm: 130, root: 31, bars: 104, seed: 41,
    chords: [MIN9, over(-2, [0, 4, 7]), over(-4, [0, 4, 7, 11]), over(-2, [0, 4, 7])] },
];

const SLOW_SONGS: readonly Song[] = [
  { title: 'Regn på Götgatan', style: 'slow', bpm: 82, root: 33, bars: 60, seed: 5,
    chords: [MIN9, over(5, [0, 3, 7, 10]), over(-4, [0, 4, 7, 11]), over(-5, [0, 4, 7, 10])] },
  { title: 'Kaffe och cigaretter', style: 'slow', bpm: 88, root: 36, bars: 64, seed: 17,
    chords: [[0, 4, 7, 11, 14], over(-3, MIN9), over(2, [0, 3, 7, 10]), over(7, [0, 4, 7, 10])] },
  { title: 'Fönsterplats', style: 'slow', bpm: 76, root: 31, bars: 56, seed: 29,
    chords: [MIN9, over(3, [0, 4, 7, 11]), over(-2, [0, 4, 7, 9]), over(5, [0, 3, 7, 10])] },
  { title: 'Stängt för säsongen', style: 'slow', bpm: 80, root: 35, bars: 60, seed: 43,
    chords: [MIN9, over(-4, [0, 4, 7, 11]), over(3, [0, 4, 7, 11]), over(-2, [0, 4, 7])] },
];

const NIGHT_SONGS: readonly Song[] = [
  { title: 'Norrsken', style: 'night', bpm: 60, root: 38, bars: 48, seed: 3,
    chords: [[0, 7, 14, 16], over(-3, [0, 7, 10, 15]), over(5, [0, 7, 11, 16]), over(0, [0, 7, 12, 16])] },
  { title: 'Is på Mälaren', style: 'night', bpm: 56, root: 33, bars: 44, seed: 13,
    chords: [[0, 7, 14, 15], over(-4, [0, 7, 11, 16]), over(3, [0, 7, 11, 14]), over(-2, [0, 7, 14, 16])] },
  { title: 'Ytterst i skärgården', style: 'night', bpm: 64, root: 36, bars: 52, seed: 31,
    chords: [[0, 7, 11, 16], over(5, [0, 7, 11, 14]), over(-3, [0, 7, 10, 14]), over(5, [0, 7, 12, 16])] },
];

/** A chord's notes moved into the octave from `low` up, so chords change by small steps
 * instead of leaping about with their roots. */
function voiced(root: number, chord: readonly number[], low: number): number[] {
  const notes = new Set(chord.map((semitone) => low + ((((root + semitone - low) % 12) + 12) % 12)));
  return [...notes].sort((a, b) => a - b);
}

function writeDance(song: Song): RadioNote[] {
  const random = seeded(song.seed);
  const step = 60 / song.bpm / 4;
  const notes: RadioNote[] = [];
  const bassSteps = [[0, 3, 6, 10, 14], [2, 6, 10, 14], [0, 3, 6, 11, 14], [2, 5, 10, 13]][Math.floor(random() * 4)];
  const stabSteps = [[3, 6, 11], [0, 3, 10], [2, 7, 10], [3, 11, 14]][Math.floor(random() * 4)];
  // A two-bar tune of chord tones, the same each time round: a hook, not a wander.
  const tune = Array.from({ length: 32 }, () => (random() < 0.42 ? Math.floor(random() * 5) : -1));
  const breakFrom = Math.floor(song.bars / 2 / 8) * 8;
  for (let bar = 0; bar < song.bars; bar += 1) {
    const at = (sixteenth: number) => (bar * 16 + sixteenth) * step;
    const chord = song.chords[bar % song.chords.length];
    const inBreak = bar >= breakFrom && bar < breakFrom + 8;
    const outro = bar >= song.bars - 8;
    const drums = !inBreak;
    for (let sixteenth = 0; sixteenth < 16; sixteenth += 1) {
      if (drums && sixteenth % 4 === 0) notes.push(['C1', at(sixteenth), 0.3, 0.9, 'kick']);
      if (drums && bar >= 4 && sixteenth % 4 === 2) notes.push(['C1', at(sixteenth), 0.2, 0.5, 'openHat']);
      if (drums && bar >= 8 && !outro) notes.push(['C1', at(sixteenth), 0.05, sixteenth % 2 ? 0.2 : 0.32, 'hat']);
      if (bar >= 8 && !inBreak && (sixteenth === 4 || sixteenth === 12)) notes.push(['C1', at(sixteenth), 0.2, 0.6, 'clap']);
    }
    if (bar >= 8 && !inBreak && !outro) {
      for (const sixteenth of bassSteps) {
        const octave = sixteenth % 8 === 6 ? 12 : 0;
        notes.push([midiToNote(song.root + chord[0] + octave), at(sixteenth), step * 1.6, 0.75, 'bass']);
      }
    }
    if (bar >= 16 && !outro) {
      for (const sixteenth of stabSteps) {
        for (const pitch of voiced(song.root, chord, 57)) notes.push([midiToNote(pitch), at(sixteenth), 0.22, 0.5, 'stab']);
      }
    }
    if (inBreak || (bar < 8 && bar % 4 === 0) || (bar >= song.bars - 8 && bar % 4 === 0)) {
      const length = inBreak ? 16 * step : 60 * step;
      for (const pitch of voiced(song.root, chord, 55)) notes.push([midiToNote(pitch), at(0), length, 0.5, 'pad']);
    }
    const tuneOn = (bar >= 32 && !outro) || inBreak;
    if (tuneOn) {
      const tones = voiced(song.root, chord, 69);
      for (let sixteenth = 0; sixteenth < 16; sixteenth += 1) {
        const pick = tune[(bar % 2) * 16 + sixteenth];
        if (pick < 0) continue;
        const pitch = tones[pick % tones.length] + (pick >= tones.length ? 12 : 0);
        notes.push([midiToNote(pitch), at(sixteenth), 0.25, sixteenth % 4 === 0 ? 0.5 : 0.36, 'pluck']);
      }
    }
  }
  return notes;
}

function writeSlow(song: Song): RadioNote[] {
  const random = seeded(song.seed);
  const step = 60 / song.bpm / 4;
  const notes: RadioNote[] = [];
  const kicks = [[0, 7, 10], [0, 10], [0, 3, 10], [0, 9]][Math.floor(random() * 4)];
  const phrase = Array.from({ length: 64 }, (_, index) => (index < 48 && random() < 0.2 ? Math.floor(random() * 5) : -1));
  for (let bar = 0; bar < song.bars; bar += 1) {
    // Every other sixteenth late: the lean that makes a slow beat walk.
    const at = (sixteenth: number) => (bar * 16 + sixteenth + (sixteenth % 2 ? 0.28 : 0)) * step;
    const chord = song.chords[bar % song.chords.length];
    const last = bar >= song.bars - 4;
    const drums = bar >= 4 && !last && !(bar >= 28 && bar < 32);
    if (drums) {
      for (const sixteenth of kicks) notes.push(['C1', at(sixteenth), 0.3, sixteenth ? 0.62 : 0.8, 'kick']);
      for (const sixteenth of [4, 12]) notes.push(['C1', at(sixteenth), 0.2, 0.55, 'snare']);
      for (let sixteenth = 0; sixteenth < 16; sixteenth += 2) notes.push(['C1', at(sixteenth), 0.05, 0.2 + random() * 0.12, 'hat']);
      if (random() < 0.5) notes.push(['C1', at(15), 0.05, 0.18, 'hat']);
    }
    const tones = voiced(song.root, chord, 55);
    // Rolled by a hair, as fingers land.
    tones.forEach((pitch, index) => notes.push([midiToNote(pitch), at(0) + index * 0.018, step * 13, 0.46, 'keys']));
    if (random() < 0.55) for (const pitch of tones.slice(1)) notes.push([midiToNote(pitch), at(10), step * 4, 0.3, 'keys']);
    if (bar >= 4 && !last) {
      notes.push([midiToNote(song.root + chord[0]), at(0), step * 6, 0.72, 'bass']);
      notes.push([midiToNote(song.root + chord[0] + (random() < 0.5 ? 7 : 12)), at(10), step * 3, 0.55, 'bass']);
    }
    if (bar >= 8 && !last && Math.floor(bar / 4) % 2 === 0) {
      const high = voiced(song.root, chord, 67);
      for (let sixteenth = 0; sixteenth < 16; sixteenth += 1) {
        const pick = phrase[(bar % 4) * 16 + sixteenth];
        if (pick >= 0) notes.push([midiToNote(high[pick % high.length]), at(sixteenth), step * 4, 0.42, 'bell']);
      }
    }
  }
  return notes;
}

function writeNight(song: Song): RadioNote[] {
  const random = seeded(song.seed);
  const beat = 60 / song.bpm;
  const notes: RadioNote[] = [];
  for (let bar = 0; bar < song.bars; bar += 2) {
    const chord = song.chords[(bar / 2) % song.chords.length];
    const start = bar * 4 * beat;
    // Longer than its two bars, so each chord is still leaving as the next arrives.
    const length = Math.min(9.5 * beat, song.bars * 4 * beat - start);
    for (const pitch of voiced(song.root, chord, 52)) notes.push([midiToNote(pitch), start, length, 0.5, 'pad']);
    notes.push([midiToNote(song.root + chord[0]), start, length * 0.8, 0.4, 'bass']);
    const tones = voiced(song.root, chord, 72);
    for (let half = 1; half < 14; half += 1) {
      if (random() > 0.3) continue;
      const pitch = tones[Math.floor(random() * tones.length)] + (random() < 0.25 ? 12 : 0);
      notes.push([midiToNote(pitch), start + half * beat / 2 + random() * 0.05, 2.5, 0.22 + random() * 0.2, 'bell']);
    }
  }
  return notes;
}

const WRITERS: Readonly<Record<Style, (song: Song) => RadioNote[]>> = { dance: writeDance, slow: writeSlow, night: writeNight };

function toTrack(song: Song): RadioTrack {
  return {
    title: song.title,
    seconds: song.bars * 4 * (60 / song.bpm),
    // In order of time, which the radio's scheduler walks with one cursor.
    score: () => WRITERS[song.style](song).sort((a, b) => a[1] - b[1]),
  };
}

export const DANCE_TRACKS: readonly RadioTrack[] = DANCE_SONGS.map(toTrack);
export const SLOW_TRACKS: readonly RadioTrack[] = SLOW_SONGS.map(toTrack);
export const NIGHT_TRACKS: readonly RadioTrack[] = NIGHT_SONGS.map(toTrack);
