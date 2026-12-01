import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createSatieMusic, fullPlayableScore, MUSIC_VOLUME, nextPieceIndex, type MusicContext } from '@/game/audio/satieMusic';
import { notePan, noteToFrequency, type SatiePiano } from '@/game/audio/satiePiano';
import { SATIE_PIECES } from '@/game/audio/satieScores';

describe('the scores', () => {
  it('came across from the satie repository whole: every piece has a theme and a running time', () => {
    expect(SATIE_PIECES.length).toBeGreaterThan(20);
    expect(SATIE_PIECES.map((piece) => piece.id)).toContain('gymnopedie-1');
    for (const piece of SATIE_PIECES) {
      expect(piece.notes.length).toBeGreaterThan(0);
      expect(piece.seconds).toBeGreaterThan(60);
      for (const [pitch, time, duration, velocity] of piece.notes) {
        expect(pitch).toMatch(/^[A-G][#b]?-?\d$/);
        expect(time).toBeGreaterThanOrEqual(0);
        expect(duration).toBeGreaterThan(0);
        expect(velocity).toBeGreaterThan(0);
        expect(velocity).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('satiePiano', () => {
  it('tunes to A440 in equal temperament', () => {
    expect(noteToFrequency('A4')).toBeCloseTo(440, 6);
    expect(noteToFrequency('A3')).toBeCloseTo(220, 6);
    expect(noteToFrequency('C4')).toBeCloseTo(261.626, 2);
    expect(noteToFrequency('F#4')).toBeCloseTo(noteToFrequency('Gb4'), 9);
    expect(noteToFrequency('nonsense')).toBe(440);
  });

  it('pans low notes left and high ones right, as sat at the keyboard', () => {
    expect(notePan('C2')).toBeLessThan(0);
    expect(notePan('C4')).toBe(0);
    expect(notePan('C6')).toBeGreaterThan(0);
    expect(Math.abs(notePan('C8'))).toBeLessThanOrEqual(0.6);
  });
});

describe('fullPlayableScore', () => {
  it('repeats a short theme to fill the piece, in order, never ringing past its end', () => {
    const piece = SATIE_PIECES.find((candidate) => candidate.id === 'gymnopedie-1')!;
    const score = fullPlayableScore(piece);
    expect(score.length).toBeGreaterThan(piece.notes.length * 4);
    for (let index = 1; index < score.length; index += 1) expect(score[index][1]).toBeGreaterThanOrEqual(score[index - 1][1]);
    for (const [, time, duration, velocity] of score) {
      expect(time + duration).toBeLessThanOrEqual(piece.seconds + 1e-9);
      expect(velocity).toBeGreaterThanOrEqual(0.32);
      expect(velocity).toBeLessThanOrEqual(0.88);
    }
    // It reaches into the last part of the piece.
    expect(score[score.length - 1][1]).toBeGreaterThan(piece.seconds * 0.8);
  });

  it('plays a theme that already fills its time as written', () => {
    const piece = { id: 'long', title: 'Long', mood: 'ambient' as const, seconds: 10, notes: [['C4', 0, 9, 0.6]] as const };
    expect(fullPlayableScore(piece)).toEqual([['C4', 0, 9, 0.6]]);
  });
});

describe('nextPieceIndex', () => {
  it('never plays the same piece twice running', () => {
    for (let current = 0; current < 5; current += 1) {
      for (const roll of [0, 0.2, 0.5, 0.99]) {
        const next = nextPieceIndex(() => roll, current, 5);
        expect(next).not.toBe(current);
        expect(next).toBeGreaterThanOrEqual(0);
        expect(next).toBeLessThan(5);
      }
    }
    expect(nextPieceIndex(() => 0.99, null, 5)).toBe(4);
  });
});

describe('createSatieMusic', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Just enough of an AudioContext, with a clock the test moves. */
  function fakeAudio() {
    const ramps: Array<{ target: number; tau: number }> = [];
    const gain = {
      value: 0,
      cancelScheduledValues: vi.fn(),
      setValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn((target: number, _at: number, tau: number) => { ramps.push({ target, tau }); }),
    };
    const node = () => ({ gain, connect: vi.fn() }) as unknown as GainNode;
    const context = {
      currentTime: 0,
      state: 'suspended',
      destination: {} as AudioNode,
      resume: vi.fn(async () => { context.state = 'running'; }),
      createGain: node,
    };
    const played: Array<{ note: string; start: number }> = [];
    const piano: SatiePiano = {
      output: node(),
      play: (note, _velocity, _duration, start) => { played.push({ note, start }); },
    };
    return { context, piano, played, ramps };
  }

  it('does nothing at all where there is no Web Audio', () => {
    const music = createSatieMusic({ createContext: () => null });
    expect(() => {
      music.unlock();
      music.setPlaying(true);
      vi.advanceTimersByTime(2000);
      music.setPlaying(false);
      music.dispose();
    }).not.toThrow();
    expect(music.title).toBeNull();
  });

  it('fades in and plays the score ahead of the audio clock, then fades out and stops', () => {
    const audio = fakeAudio();
    const music = createSatieMusic({
      createContext: () => audio.context as unknown as MusicContext,
      createPiano: () => audio.piano,
      random: () => 0,
    });
    music.setPlaying(true);
    expect(audio.context.resume).toHaveBeenCalled();
    expect(audio.ramps.at(-1)?.target).toBe(MUSIC_VOLUME);
    expect(audio.played.length).toBeGreaterThan(0);
    // Handed over a little ahead of when they sound, never all at once.
    for (const { start } of audio.played) expect(start).toBeLessThan(audio.context.currentTime + 2);
    const first = audio.played.length;
    for (let second = 0; second < 20; second += 1) {
      audio.context.currentTime += 1;
      vi.advanceTimersByTime(1000);
    }
    expect(audio.played.length).toBeGreaterThan(first);
    for (const { start } of audio.played) expect(start).toBeLessThan(audio.context.currentTime + 2);
    expect(music.title).toBe(SATIE_PIECES[0].title);

    music.setPlaying(false);
    expect(audio.ramps.at(-1)?.target).toBe(0);
    const stopped = audio.played.length;
    for (let second = 0; second < 10; second += 1) {
      audio.context.currentTime += 1;
      vi.advanceTimersByTime(1000);
    }
    expect(audio.played.length).toBe(stopped);
    expect(music.title).toBeNull();
  });

  it('moves on to another piece after a breath when one ends', () => {
    const audio = fakeAudio();
    const rolls = [0, 0.5];
    const music = createSatieMusic({
      createContext: () => audio.context as unknown as MusicContext,
      createPiano: () => audio.piano,
      random: () => rolls.shift() ?? 0.5,
    });
    music.setPlaying(true);
    const firstTitle = SATIE_PIECES[0].title;
    for (let second = 0; second < SATIE_PIECES[0].seconds + 10; second += 1) {
      audio.context.currentTime += 1;
      vi.advanceTimersByTime(1000);
    }
    expect(music.title).not.toBe(firstTitle);
    expect(music.title).not.toBeNull();
  });

  it('lets the browser start the context at the first press, even with the music off', () => {
    const audio = fakeAudio();
    const createContext = vi.fn(() => audio.context as unknown as MusicContext);
    const music = createSatieMusic({ createContext, createPiano: () => audio.piano });
    music.unlock();
    music.unlock();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(audio.context.resume).toHaveBeenCalledTimes(1);
    expect(audio.played).toHaveLength(0);
  });
});
