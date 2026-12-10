import { describe, expect, it } from 'vitest';
import { notePan, noteToFrequency } from '@/game/audio/satiePiano';
import { SATIE_PIECES } from '@/game/audio/satieScores';

/**
 * satiePiano.ts's pitch maths and satieScores.ts's data had no tests (satieMusic.ts,
 * the scheduler, did). A wrong semitone table would detune every played piece
 * silently; the score data is checked the way the game consumes it: every note the
 * piano is asked for must be a note it can name.
 */

describe('noteToFrequency', () => {
  it('tunes A4 to 440 and octaves by doubling', () => {
    expect(noteToFrequency('A4')).toBe(440);
    expect(noteToFrequency('A5')).toBeCloseTo(880, 6);
    expect(noteToFrequency('A3')).toBeCloseTo(220, 6);
    expect(noteToFrequency('C4')).toBeCloseTo(261.63, 1);
  });

  it('treats enharmonic spellings as the same pitch', () => {
    expect(noteToFrequency('C#4')).toBeCloseTo(noteToFrequency('Db4'), 9);
    expect(noteToFrequency('F#3')).toBeCloseTo(noteToFrequency('Gb3'), 9);
    expect(noteToFrequency('A#4')).toBeCloseTo(noteToFrequency('Bb4'), 9);
  });

  it('steps by semitone in equal temperament', () => {
    expect(noteToFrequency('B4') / noteToFrequency('A4')).toBeCloseTo(2 ** (2 / 12), 9);
    expect(noteToFrequency('A4') / noteToFrequency('G4')).toBeCloseTo(2 ** (2 / 12), 9);
  });

  it('falls back to A4 for an unreadable pitch rather than silence', () => {
    expect(noteToFrequency('')).toBe(440);
    expect(noteToFrequency('hello')).toBe(440);
    expect(noteToFrequency('H2')).toBe(440);
    expect(noteToFrequency('A#')).toBe(440);
  });
});

describe('notePan', () => {
  it('centres middle C and spreads by octave', () => {
    expect(notePan('C4')).toBe(0);
    expect(notePan('C5')).toBeCloseTo(0.22, 9);
    expect(notePan('C3')).toBeCloseTo(-0.22, 9);
    // Pan is by register round middle C, not by pitch inside the octave.
    expect(notePan('A4')).toBe(0);
    expect(notePan('F#4')).toBe(0);
  });

  it('clamps to the stereo field', () => {
    expect(notePan('C9')).toBe(0.6);
    expect(notePan('C0')).toBe(-0.6);
  });

  it('defaults an octave-less note to middle C\u2019s seat', () => {
    expect(notePan('C')).toBe(0);
  });
});

describe('SATIE_PIECES', () => {
  it('ships named pieces with playable notes and sane timing', () => {
    expect(SATIE_PIECES.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    const moods = new Set(['ambient', 'melancholy', 'mystical', 'eccentric']);
    for (const piece of SATIE_PIECES) {
      expect(piece.id).toBeTruthy();
      expect(ids.has(piece.id)).toBe(false);
      ids.add(piece.id);
      expect(piece.title.length).toBeGreaterThan(0);
      expect(moods.has(piece.mood)).toBe(true);
      expect(piece.seconds).toBeGreaterThan(0);
      expect(piece.notes.length).toBeGreaterThan(0);
      for (const [name, start, duration, velocity] of piece.notes) {
        // Every written note must survive the piano's own pitch parser.
        expect(name).toMatch(/^[A-G][#b]?-?\d+$/);
        expect(noteToFrequency(name)).toBeGreaterThan(20);
        expect(noteToFrequency(name)).toBeLessThan(8000);
        expect(start).toBeGreaterThanOrEqual(0);
        expect(duration).toBeGreaterThan(0);
        expect(velocity).toBeGreaterThan(0);
        expect(velocity).toBeLessThanOrEqual(1);
        // Notes belong to the stated running time the theme loops over.
        expect(start).toBeLessThan(piece.seconds);
      }
    }
  });
});
